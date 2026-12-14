import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import embeddingManifestJson from '@/lib/agent/generated/embedding-manifest.json'
import toolSearchIndexJson from '@/lib/agent/generated/tool-search-index.json'
import { rankToolsWithBm25, tokenizeForToolSearch } from '@/lib/agent/tool-bm25'
import { selectRelevantTools } from '@/lib/agent/tool-pruning'
import { type EmbeddingManifestFile, TOOL_EMBEDDING_MODEL_SPEC, type ToolSearchIndexFile } from '@/lib/agent/tool-retrieval-types'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { LOCALES } from '@/lib/i18n/locales'
import { formatWorkdeskBatchSummary } from '@/lib/workdesk/batch-queue-types'
import { collectBuiltInToolCatalog, computeCatalogToolsHash } from '@/scripts/embedding/collect-tool-catalog'

function makeTool(name: string, description = ''): AgentToolDefinition {
  return {
    type: 'function',
    function: {
      name,
      description: description || name,
      parameters: { type: 'object', properties: {} },
    },
  }
}

describe('WebMCP prebuilt L0 catalog & BM25 retrieval', () => {
  it('keeps generated L0 search index, manifest, and embedding binary synchronized with built-in tools', () => {
    const catalog = collectBuiltInToolCatalog()
    const expectedHash = computeCatalogToolsHash(catalog)
    const indexJson = toolSearchIndexJson as ToolSearchIndexFile
    const manifest = embeddingManifestJson as EmbeddingManifestFile

    expect(catalog.length).toBeGreaterThanOrEqual(80)
    expect(indexJson.toolsHash).toBe(expectedHash)
    expect(indexJson.entries).toHaveLength(catalog.length)

    expect(manifest.modelId).toBe(TOOL_EMBEDDING_MODEL_SPEC.id)
    expect(manifest.pooling).toBe('cls')
    expect(manifest.normalize).toBe(true)
    expect(manifest.dimensions).toBe(384)
    expect(manifest.toolsHash).toBe(expectedHash)
    expect(manifest.entries).toHaveLength(catalog.length)

    const binPath = path.join(process.cwd(), 'public/generated/tool-embeddings.bin')
    expect(existsSync(binPath)).toBe(true)
    expect(readFileSync(binPath).byteLength).toBe(manifest.entries.length * manifest.dimensions * 4)
  })

  it('recalls colloquial Chinese requests via L0 BM25 + curated aliases', () => {
    const indexJson = toolSearchIndexJson as ToolSearchIndexFile
    const tools: AgentToolDefinition[] = indexJson.entries.map((entry) => makeTool(entry.name, entry.description))

    const cherryPickTop = rankToolsWithBm25('把那笔提交摘过来', tools, indexJson.entries)
      .slice(0, 5)
      .map((item) => item.name)
    expect(cherryPickTop).toContain('yggit_cherry_pick_commit')

    const stashTop = rankToolsWithBm25('恢复昨晚暂存的东西', tools, indexJson.entries)
      .slice(0, 5)
      .map((item) => item.name)
    expect(stashTop.some((name) => name === 'yggit_apply_stash' || name === 'yggit_pop_stash')).toBe(true)

    const worktreeTop = rankToolsWithBm25('帮我新建一个 worktree 工作树', tools, indexJson.entries)
      .slice(0, 5)
      .map((item) => item.name)
    expect(worktreeTop).toContain('yggit_create_worktree')
  })

  it('prunes unrelated external mcp_* tools instead of injecting every MCP tool blindly', () => {
    const mcpJira = makeTool('mcp_jira_search_issues', 'Search Jira tickets and sprint issues by assignee or key')
    const mcpSlack = makeTool('mcp_slack_post_message', 'Send chat message to a Slack channel')
    const mcpFigma = makeTool('mcp_figma_export_frames', 'Export design frames and SVG assets from Figma')
    const mcpNotion = makeTool('mcp_notion_query_database', 'Query Notion wiki pages and product notes')
    const mcpBilling = makeTool('mcp_billing_list_invoices', 'List Stripe billing invoices and receipts')
    const mcpCalendar = makeTool('mcp_calendar_create_event', 'Schedule Google Calendar meeting invitations')
    const coreTools = [
      makeTool('yggit_get_project_context', 'Get current active project context'),
      makeTool('get_merged_branches', 'List branches merged into target branch'),
      makeTool('get_unmerged_branches', 'List branches not yet merged'),
      makeTool('yggit_audit_stashes', 'Audit stash entries'),
      makeTool('yggit_create_worktree', 'Create git worktree'),
      mcpJira,
      mcpSlack,
      mcpFigma,
      mcpNotion,
      mcpBilling,
      mcpCalendar,
    ]

    const selected = selectRelevantTools('Search Jira tickets assigned to me', coreTools, 'compact').map((t) => t.function.name)
    expect(selected).toContain('mcp_jira_search_issues')
    expect(selected).not.toContain('mcp_billing_list_invoices')
    expect(selected).not.toContain('mcp_figma_export_frames')
  })

  it('tokenizes and retrieves tools across all 10 supported Yggit languages including Cyrillic and accented Latin', () => {
    const indexJson = toolSearchIndexJson as ToolSearchIndexFile
    const tools: AgentToolDefinition[] = indexJson.entries.map((entry) => makeTool(entry.name, entry.description))

    // Russian Cyrillic & French/German/Spanish/Portuguese diacritics must tokenize without truncation or dropping
    expect(tokenizeForToolSearch('пакетная синхронизация')).toContain('пакетная')
    expect(tokenizeForToolSearch('búsqueda')).toEqual(expect.arrayContaining(['búsqueda', 'busqueda']))
    expect(tokenizeForToolSearch('vérifier l’opérabilité')).toEqual(expect.arrayContaining(['verifier', 'operabilite']))
    expect(tokenizeForToolSearch('sincronização')).toEqual(expect.arrayContaining(['sincronização', 'sincronizacao']))
    expect(tokenizeForToolSearch('Betriebsbereitschaft prüfen')).toEqual(expect.arrayContaining(['betriebsbereitschaft', 'prufen']))

    const multilingualQueries: Array<{ locale: string; query: string; expectedTool: string }> = [
      { locale: 'en', query: 'workdesk batch queue', expectedTool: 'execute_workdesk_batch' },
      { locale: 'zh', query: '队列同步默认分支', expectedTool: 'execute_workdesk_batch' },
      { locale: 'cht', query: '工作台批次執行', expectedTool: 'execute_workdesk_batch' },
      { locale: 'ja', query: '操作可能か確認', expectedTool: 'check_repo_operability' },
      { locale: 'ko', query: '작업 가능 여부 확인', expectedTool: 'check_repo_operability' },
      { locale: 'fr', query: 'lot de synchronisation', expectedTool: 'execute_workdesk_batch' },
      { locale: 'de', query: 'Stapel-Synchronisierung', expectedTool: 'execute_workdesk_batch' },
      { locale: 'es', query: 'lote de sincronizacion', expectedTool: 'execute_workdesk_batch' },
      { locale: 'ru', query: 'пакетная синхронизация', expectedTool: 'execute_workdesk_batch' },
      { locale: 'pt-BR', query: 'sincronizacao em lote', expectedTool: 'execute_workdesk_batch' },
    ]

    for (const { query, expectedTool } of multilingualQueries) {
      const top5 = rankToolsWithBm25(query, tools, indexJson.entries)
        .slice(0, 5)
        .map((item) => item.name)
      expect(top5).toContain(expectedTool)
    }

    // Batch summaries localize cleanly for every locale declared in LOCALES
    for (const locale of LOCALES) {
      const text = formatWorkdeskBatchSummary(
        {
          taskId: 'sync-default-branches',
          operation: 'sync_default_branch',
          dryRun: false,
          concurrency: 3,
          perOriginConcurrency: 2,
          staggerMs: 0,
          total: 2,
          succeededCount: 2,
          alreadyUpToDateCount: 0,
          skippedCount: 0,
          failedCount: 0,
          rateLimitedCount: 0,
          durationMs: 1000,
          interruptedByRateLimit: false,
          succeededItems: [],
          unresolvedItems: [],
        },
        locale
      )
      expect(text).toContain('sync-default-branches')
      expect(text).toContain('2 / 2')
    }
  })
})
