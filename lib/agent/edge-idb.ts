import { AGENT_CHATS_DATABASE } from '@/lib/storage/databases'

import type { AgentChatMessage } from './types'

export interface EdgeWorkerRunRecord {
  runId: string
  projectKey: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  startedAt: number
  updatedAt: number
  error?: string
}

export interface EdgeStoredAgentThread {
  version: 1
  projectKey: string
  updatedAt: number
  seq: number
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  activeRun: EdgeWorkerRunRecord | null
}

const STORE_NAME = 'threads'

function openEdgeChatDb(): Promise<IDBDatabase | null> {
  const idb = typeof globalThis !== 'undefined' ? (globalThis as { indexedDB?: IDBFactory }).indexedDB : undefined
  if (!idb) return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = idb.open(AGENT_CHATS_DATABASE, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'projectKey' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function readEdgeIdbThread(projectKey: string): Promise<EdgeStoredAgentThread | null> {
  const db = await openEdgeChatDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(projectKey)
      req.onsuccess = () => {
        const res = req.result as Partial<EdgeStoredAgentThread> | undefined
        if (res && res.version === 1 && Array.isArray(res.messages)) {
          resolve(res as EdgeStoredAgentThread)
        } else {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
      tx.oncomplete = () => db.close()
    } catch {
      db.close()
      resolve(null)
    }
  })
}

export async function writeEdgeIdbThread(thread: EdgeStoredAgentThread): Promise<void> {
  const db = await openEdgeChatDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(thread)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function deleteEdgeIdbThread(projectKey: string): Promise<void> {
  const db = await openEdgeChatDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(projectKey)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}
