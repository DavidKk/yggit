import type { EdgeStoredAgentThread } from '@/lib/agent/edge-idb'
import { createEdgeSharedWorkerHost, type EdgeWorkerServerMessage, type WorkerPortLike } from '@/lib/agent/edge-worker-core'
import { DEFAULT_AGENT_CONFIG } from '@/lib/agent/types'

function createFakePort() {
  const incomingListeners: Array<(event: MessageEvent<unknown>) => void> = []
  const received: EdgeWorkerServerMessage[] = []
  let open = true

  const port: WorkerPortLike = {
    postMessage: (msg) => {
      if (!open) throw new Error('Port closed')
      received.push(msg as EdgeWorkerServerMessage)
    },
    addEventListener: (type, fn) => {
      if (type === 'message') incomingListeners.push(fn)
    },
    start: () => {},
  }

  return {
    port,
    received,
    send: (data: unknown) => {
      for (const fn of incomingListeners) {
        fn({ data } as MessageEvent<unknown>)
      }
    },
    close: () => {
      open = false
    },
  }
}

describe('EDGE SharedWorker host core', () => {
  it('continues completing an EDGE run for Tab B after Tab A closes mid-stream and persists to storage', async () => {
    const idbStore = new Map<string, EdgeStoredAgentThread>()
    let pushChunk!: (sseChunk: string) => void
    let finishStream!: () => void

    const fakeFetch = jest.fn(async () => {
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          pushChunk = (text) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`))
          }
          finishStream = () => {
            controller.enqueue(encoder.encode('data: [DONE]\n\n'))
            controller.close()
          }
        },
      })
      return {
        ok: true,
        status: 200,
        body: stream,
      } as unknown as Response
    })

    const host = createEdgeSharedWorkerHost({
      fetchFn: fakeFetch as unknown as typeof fetch,
      readThread: async (k) => idbStore.get(k) ?? null,
      writeThread: async (t) => {
        idbStore.set(t.projectKey, t)
      },
      deleteThread: async (k) => {
        idbStore.delete(k)
      },
    })

    const tabA = createFakePort()
    const tabB = createFakePort()
    host.connectPort(tabA.port)
    host.connectPort(tabB.port)

    const projectKey = 'edge:remote:git.example.com/team/web'
    tabA.send({
      type: 'start_run',
      requestId: 'req_1',
      payload: {
        projectKey,
        messages: [
          { id: 'u1', role: 'user', content: 'Check PR', createdAt: 1 },
          { id: 'a1', role: 'assistant', content: '', isStreaming: true, createdAt: 2 },
        ],
        assistantMsgId: 'a1',
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini', stream: true, apiKey: 'sk-test' },
      },
    })

    await new Promise((r) => setTimeout(r, 15))
    expect(tabA.received.some((m) => m.type === 'start_ack' && m.ok)).toBe(true)
    expect(tabB.received.some((m) => m.type === 'thread' && m.thread.activeRun?.status === 'running')).toBe(true)

    // Duplicate concurrent run in Tab B is rejected with conflict
    tabB.send({
      type: 'start_run',
      requestId: 'req_conflict',
      payload: {
        projectKey,
        messages: [
          { id: 'u2', role: 'user', content: 'Another', createdAt: 3 },
          { id: 'a2', role: 'assistant', content: '', isStreaming: true, createdAt: 4 },
        ],
        assistantMsgId: 'a2',
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
      },
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(tabB.received.some((m) => m.type === 'start_ack' && m.requestId === 'req_conflict' && !m.ok && m.conflict)).toBe(true)

    // Simulate closing Tab A completely mid-run
    tabA.close()
    host.disconnectPort(tabA.port)

    // Stream delta and complete while only Tab B remains connected
    pushChunk('Looks ')
    await new Promise((r) => setTimeout(r, 10))
    pushChunk('good!')
    finishStream()
    await new Promise((r) => setTimeout(r, 30))

    const tabBThreads = tabB.received.filter((m): m is Extract<EdgeWorkerServerMessage, { type: 'thread' }> => m.type === 'thread')
    const latestTabB = tabBThreads[tabBThreads.length - 1]?.thread
    expect(latestTabB?.activeRun?.status).toBe('completed')
    expect(latestTabB?.messages[1]?.content).toBe('Looks good!')
    expect(Boolean(latestTabB?.messages[1]?.isStreaming)).toBe(false)

    // Stored in IndexedDB mock; a fresh Tab C subscribing immediately sees the completed conversation
    expect(idbStore.get(projectKey)?.messages[1]?.content).toBe('Looks good!')
    const tabC = createFakePort()
    host.connectPort(tabC.port)
    tabC.send({ type: 'subscribe', projectKey })
    await new Promise((r) => setTimeout(r, 10))
    const tabCMsg = tabC.received.find((m): m is Extract<EdgeWorkerServerMessage, { type: 'thread' }> => m.type === 'thread')
    expect(tabCMsg?.thread.messages[1]?.content).toBe('Looks good!')

    // Clearing clears IndexedDB & notifies remaining tabs
    tabB.send({ type: 'clear_thread', projectKey })
    await new Promise((r) => setTimeout(r, 10))
    expect(idbStore.has(projectKey)).toBe(false)

    // Subsequent tab subscribe on an idle cleared project must NOT emit an empty thread that overwrites client history
    const tabD = createFakePort()
    host.connectPort(tabD.port)
    tabD.send({ type: 'subscribe', projectKey })
    await new Promise((r) => setTimeout(r, 10))
    expect(tabD.received.filter((m) => m.type === 'thread')).toEqual([])
  })
})
