import type { AgentModelProfile } from '@/lib/agent/model-profiles'
import { createEmptyCapabilityMapStore, mergeAiCapabilityGroups, projectPerceivedCapabilities, renameCapabilityGroupInStore } from '@/lib/workdesk/capability-map-store'
import { buildClosedSetCandidates, classifyModelProfileTier, evaluateCapabilityModelGate, parseClosedSetCapabilityResponse } from '@/lib/workdesk/capability-model-gate'
import { buildCapabilityTreemapTiles } from '@/lib/workdesk/capability-treemap'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'

function makeProfile(
  overrides: Partial<AgentModelProfile> & { provider: AgentModelProfile['config']['provider']; model: string; baseUrl?: string; apiKey?: string }
): AgentModelProfile {
  return {
    id: overrides.id || `prof_${overrides.provider}`,
    name: overrides.name || overrides.model,
    enabled: overrides.enabled ?? true,
    config: {
      provider: overrides.provider,
      baseUrl: overrides.baseUrl ?? 'https://api.openai.com/v1',
      apiKey: overrides.apiKey ?? '',
      model: overrides.model,
      temperature: 0.2,
      maxTokens: 2048,
      stream: true,
    },
  }
}

function makePerceivedModule(repoName: string, moduleKey: string, ticketId?: string): PerceivedRepoModule {
  const repoKey = `https://git.acme.com/${repoName}`
  return {
    id: `${repoKey}::${moduleKey}`,
    repoKey,
    repoName,
    remoteUrl: `${repoKey}.git`,
    provider: 'gitlab',
    moduleKey,
    totalFilesCount: 4,
    trunkFilesCount: 2,
    inFlightFilesCount: 2,
    percentage: 50,
    branches: [
      {
        branchName: ticketId ? `feature/${ticketId}/sync` : 'main',
        isPrimary: !ticketId,
        health: 'healthy',
        touchedFilesCount: 4,
        lastAuthor: 'dev',
        lastDate: '2026-12-31T00:00:00Z',
        tipHash: 'abc12345',
        ticketOrIssueId: ticketId,
      },
    ],
    overlappingFiles: [],
    artifactTags: [],
    sampleFiles: [{ path: `src/${moduleKey}/index.ts`, commitHash: 'abc12345', onTrunk: true, isOverlapping: false }],
    lastUpdatedAt: '2026-12-31T00:00:00Z',
  }
}

describe('Model-Gated L1 Business Capability Gate & Closed-Set Clustering', () => {
  it('returns unavailable hard gate when zero usable models are connected', () => {
    const unconfiguredCloud = makeProfile({
      id: 'p_empty_openai',
      provider: 'openai',
      model: 'gpt-4o',
      apiKey: '',
    })
    const unavailableBrowserAi = makeProfile({
      id: 'p_browser_ai',
      provider: 'browser-ai',
      model: 'gemini-nano',
    })

    const gate = evaluateCapabilityModelGate([unconfiguredCloud, unavailableBrowserAi], undefined, {
      browserAiAvailable: false,
    })
    expect(gate.status).toBe('unavailable')
    expect(gate.candidates).toHaveLength(0)
  })

  it('classifies local/browser models as local_free, cloud models as cloud_metered, and recommends local_free first', () => {
    const cloudLarge = makeProfile({
      id: 'p_cloud_pro',
      provider: 'openai',
      model: 'gpt-5.4',
      apiKey: 'sk-test-123',
    })
    const localOllama = makeProfile({
      id: 'p_ollama',
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5-coder:3b',
    })
    const browserWebGpu = makeProfile({
      id: 'p_webgpu',
      provider: 'browser-local',
      model: 'Qwen3.5-0.8B-ONNX',
    })

    expect(classifyModelProfileTier(cloudLarge)).toBe('cloud_metered')
    expect(classifyModelProfileTier(localOllama)).toBe('local_free')
    expect(classifyModelProfileTier(browserWebGpu)).toBe('local_free')

    const gate = evaluateCapabilityModelGate([cloudLarge, localOllama, browserWebGpu], 'p_cloud_pro')
    expect(gate.status).toBe('ready')
    expect(gate.recommendedProfileId).toBe('p_ollama')
  })

  it('parses closed-set integer memberIdx responses deterministically and falls back omitted indices without losing modules', () => {
    const mods = [makePerceivedModule('web-storefront', 'checkout'), makePerceivedModule('order-service', 'payment'), makePerceivedModule('admin-portal', 'audit')]
    const candidates = buildClosedSetCandidates(mods)

    const rawLlmOutput =
      '```json\n{"groups":[{"name":"交易与收银台","domainDesc":"负责下单结算与支付核销","changeSummary":"新增多币种收银校验与退款回调","highlights":["多币种校验","退款回调"],"memberIdx":[1,2,999,2]}]}\n```'
    const proposals = parseClosedSetCapabilityResponse(rawLlmOutput, candidates)

    expect(proposals).toEqual([
      {
        name: '交易与收银台',
        domainDesc: '负责下单结算与支付核销',
        changeSummary: '新增多币种收银校验与退款回调',
        highlights: ['多币种校验', '退款回调'],
        moduleIds: ['https://git.acme.com/web-storefront::checkout', 'https://git.acme.com/order-service::payment'],
      },
      {
        name: 'admin-portal / audit',
        moduleIds: ['https://git.acme.com/admin-portal::audit'],
      },
    ])
  })

  it('protects user-renamed / user-locked capability groups from AI overwrite during subsequent background syncs', () => {
    const mods = [makePerceivedModule('web-storefront', 'checkout'), makePerceivedModule('order-service', 'payment'), makePerceivedModule('admin-portal', 'audit')]

    let store = createEmptyCapabilityMapStore()
    store.settings.enabled = true

    store = mergeAiCapabilityGroups({
      store,
      inferredGroups: [
        { id: 'cap_checkout', name: 'Checkout Flow', moduleIds: [mods[0]!.id, mods[1]!.id] },
        { id: 'cap_audit', name: 'Audit Logs', moduleIds: [mods[2]!.id] },
      ],
      allKnownModuleIds: mods.map((m) => m.id),
      now: 100,
    })

    // User renames `cap_checkout` -> locks its title and member assignments
    store = renameCapabilityGroupInStore(store, 'cap_checkout', '核心收银与支付链路', 200)

    // Subsequent AI sync attempts to rename it back and steal mods[0] into another group
    const afterResync = mergeAiCapabilityGroups({
      store,
      inferredGroups: [
        { id: 'cap_checkout', name: 'AI Overwrite Attempt', moduleIds: [mods[0]!.id] },
        { id: 'cap_other', name: 'Merged Bucket', moduleIds: [mods[1]!.id, mods[2]!.id] },
      ],
      allKnownModuleIds: mods.map((m) => m.id),
      now: 300,
    })

    const lockedGroup = afterResync.groups.find((g) => g.id === 'cap_checkout')!
    expect(lockedGroup.name).toBe('核心收银与支付链路')
    expect(lockedGroup.moduleIds).toEqual([mods[0]!.id, mods[1]!.id])

    const projected = projectPerceivedCapabilities({
      modules: mods,
      store: afterResync,
      scope: 'global',
    })
    expect(projected[0]?.title).toBe('核心收银与支付链路')
    expect(projected[0]?.repoSlices).toHaveLength(2)
  })

  it('correlates L0 cross-repo modules strictly by shared ticket/issue tokens without AI when L1 is disabled', () => {
    const mods = [
      makePerceivedModule('theme-editor', 'canvas', 'JZY-2944'),
      makePerceivedModule('backend-admin', 'theme', 'JZY-2944'),
      makePerceivedModule('seo-service', 'sitemap'),
    ]
    const store = createEmptyCapabilityMapStore()

    const rows = projectPerceivedCapabilities({
      modules: mods,
      store,
      scope: 'global',
    })

    expect(rows).toHaveLength(2)
    expect(rows[0]?.correlationTokens).toContain('JZY-2944')
    expect(rows[0]?.repoSlices.map((s) => s.repoName)).toEqual(['theme-editor', 'backend-admin'])
  })

  it('never falsely merges unrelated repositories sharing non-standard default trunk branches like auto_deve, and tiles squarified treemap to 100% area', () => {
    const modA: PerceivedRepoModule = {
      ...makePerceivedModule('backend-admin', 'theme'),
      branches: [
        {
          branchName: 'auto_deve',
          isPrimary: true,
          health: 'healthy',
          touchedFilesCount: 12,
          lastAuthor: 'dev1',
          lastDate: '2026-12-31T00:00:00Z',
          tipHash: 'h1',
        },
      ],
    }
    const modB: PerceivedRepoModule = {
      ...makePerceivedModule('order-api', 'invoice'),
      branches: [
        {
          branchName: 'auto_deve',
          isPrimary: true,
          health: 'healthy',
          touchedFilesCount: 6,
          lastAuthor: 'dev2',
          lastDate: '2026-12-31T00:00:00Z',
          tipHash: 'h2',
        },
      ],
    }

    const rows = projectPerceivedCapabilities({
      modules: [modA, modB],
      store: createEmptyCapabilityMapStore(),
      scope: 'global',
    })

    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.title)).toEqual(['backend-admin / theme', 'order-api / invoice'])

    const manyMods = Array.from({ length: 11 }, (_, idx) => makePerceivedModule(`repo-${idx}`, `mod-${idx}`))
    const manyRows = projectPerceivedCapabilities({
      modules: manyMods,
      store: createEmptyCapabilityMapStore(),
      scope: 'global',
    })
    const tiles = buildCapabilityTreemapTiles(manyRows, 2.65)
    expect(tiles).toHaveLength(9)
    expect(tiles[8]?.isTailGroup).toBe(true)
    expect(tiles[8]?.tailRows).toHaveLength(3)

    const totalAreaPct = tiles.reduce((sum, t) => sum + (t.wPct * t.hPct) / 100, 0)
    expect(totalAreaPct).toBeCloseTo(100, 1)

    // Skewed distribution with tiny outliers folds outliers cleanly (no narrow 4% slivers) and computes nested subTiles for multi-module capabilities
    const skewedCounts = [43, 38, 37, 37, 27, 25, 19, 3, 2, 1]
    const skewedMods = skewedCounts.map((count, idx) => ({
      ...makePerceivedModule(`repo-${idx}`, `mod-${idx}`),
      totalFilesCount: count,
      trunkFilesCount: idx % 2 === 0 ? count : 0,
      inFlightFilesCount: idx % 2 === 1 ? count : 0,
    }))
    const groupedStore = mergeAiCapabilityGroups({
      store: {
        ...createEmptyCapabilityMapStore(),
        settings: {
          ...createEmptyCapabilityMapStore().settings,
          enabled: true,
        },
      },
      inferredGroups: [
        {
          id: 'cap_core_platform',
          name: '内部平台核心',
          domainDesc: '统一内部底座与工具链',
          changeSummary: '优化模块注册与配置加载',
          moduleIds: [skewedMods[0]!.id, skewedMods[1]!.id, skewedMods[6]!.id],
        },
      ],
      allKnownModuleIds: skewedMods.map((m) => m.id),
    })
    const groupedRows = projectPerceivedCapabilities({
      modules: skewedMods,
      store: groupedStore,
      scope: 'global',
    })
    const skewedTiles = buildCapabilityTreemapTiles(groupedRows, 2.75)
    for (const tile of skewedTiles) {
      expect(tile.wPct).toBeGreaterThanOrEqual(12)
      expect(tile.hPct).toBeGreaterThanOrEqual(18)
    }
    const nestedSector = skewedTiles.find((t) => t.primaryRow?.title === '内部平台核心')
    expect(nestedSector?.subTiles.length).toBe(3)
    const nestedSubArea = (nestedSector?.subTiles || []).reduce((s, st) => s + (st.wPct * st.hPct) / 100, 0)
    expect(nestedSubArea).toBeCloseTo(100, 1)
  })
})
