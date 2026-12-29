'use client'

import { useRouter } from 'next/navigation'
import React, { createContext, useContext, useMemo } from 'react'
import { LuCircleCheck, LuCircleX, LuFolderGit2, LuTriangleAlert } from 'react-icons/lu'

import { StashTooltipContent } from '@/components/git/sidebar/StashTooltipContent'
import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { mergeProjectLookups, resolveProjectNavigationHref, resolveProjectToken, type SpotlightProjectTarget } from '@/lib/agent/project-route-resolver'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { useModeHref } from '@/lib/git/driver'
import { doesRepoMatchActive, resolveSourceRepoProject } from '@/lib/git/message-source-repo'
import { makeShareUrl } from '@/lib/git/resolver'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'

import { hasTextSelectionInside, ProjectLocateChip } from './ProjectLocateChip'

const MessageRepoContext = createContext<string | undefined>(undefined)

const ProjectHintsContext = createContext<{
  explicit?: Map<string, SpotlightProjectTarget>
  combined?: Map<string, SpotlightProjectTarget>
}>({})

type MessageLineTone = 'default' | 'fail' | 'warn'
type BatchItemStatusIcon = 'ok' | 'up_to_date' | 'fail' | 'warn'
const LineToneContext = createContext<MessageLineTone>('default')

function inferLineStatus(line: string, explicitLookup?: Map<string, SpotlightProjectTarget>): { tone: MessageLineTone; statusIcon?: BatchItemStatusIcon } {
  const trimmed = line.trim()
  const isListItem = /^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)
  if (!isListItem && /(?:成功\s*\d+|succeeded|passed|pre-flight)/i.test(trimmed)) {
    return { tone: 'default' }
  }
  if (
    /同步失败|执行失败|清理失败|失败[：:]|无拉取权限|远端仓库不存在|远端代码访问已禁用|项目已归档|远端认证或地址无效|已自动忽略|auto-ignored|认证失效|网络连接异常|分支历史已分叉|分支被工作树占用|存在未合入提交|冲突或未提交改动|存在合并冲突|处于未完成的中间态|not allowed to download|could not be found|authentication|permission denied|配置无效|\bfailed\b/i.test(
      trimmed
    )
  ) {
    return { tone: 'fail', statusIcon: isListItem ? 'fail' : undefined }
  }
  if (/\bskipped\b|已跳过|暂不可操作|已拦截跳过|工作区有未提交改动|未配置任何远程仓库|触发频控限流|正在被工作树检出|正在检出|index\.lock|跳过主分支/i.test(trimmed)) {
    return { tone: 'warn', statusIcon: isListItem ? 'warn' : undefined }
  }
  if (isListItem && /已清理或不存在|已是最新|无需同步|already up[- ]to[- ]date|already gone/i.test(trimmed)) {
    return { tone: 'default', statusIcon: 'up_to_date' }
  }
  if (isListItem && /已清理分支|分支\s+\S+\s+已同步|本地状态安全|同步成功|同步完成|执行成功|已批准|\bsucceeded\b|\bdeleted\b|\bcleaned\b|\bsynced\b/i.test(trimmed)) {
    return { tone: 'default', statusIcon: 'ok' }
  }
  if (explicitLookup && explicitLookup.size > 0) {
    const codeMatch = /`([^`]+)`/.exec(trimmed)
    if (codeMatch?.[1]) {
      const hit = explicitLookup.get(codeMatch[1].trim().toLowerCase())
      if (hit?.status === 'failed') return { tone: 'fail', statusIcon: isListItem ? 'fail' : undefined }
      if (hit?.status === 'skipped') return { tone: 'warn', statusIcon: isListItem ? 'warn' : undefined }
      if (isListItem && hit?.status === 'already_up_to_date') return { tone: 'default', statusIcon: 'up_to_date' }
      if (isListItem && hit?.status === 'succeeded') return { tone: 'default', statusIcon: 'ok' }
    }
  }
  return { tone: 'default' }
}

function renderBatchItemStatusIcon(statusIcon: BatchItemStatusIcon): React.ReactNode {
  if (statusIcon === 'fail') {
    return <LuCircleX className="mt-[3px] size-3.5 shrink-0 text-fail" aria-hidden="true" />
  }
  if (statusIcon === 'warn') {
    return <LuTriangleAlert className="mt-[3px] size-3.5 shrink-0 text-warn" aria-hidden="true" />
  }
  return <LuCircleCheck className={statusIcon === 'up_to_date' ? 'mt-[3px] size-3.5 shrink-0 text-ok/80' : 'mt-[3px] size-3.5 shrink-0 text-ok'} aria-hidden="true" />
}

const STASH_REF_EXACT_RE = /^stash@\{\d+\}$/
const COMMIT_HASH_EXACT_RE = /^[0-9a-f]{7,40}$/i
const COMMIT_HASH_WITH_ALPHA_RE = /^(?=.*[a-f])[0-9a-f]{7,40}$/i
const COMMIT_CODE_LEADING_HASH_RE = /^((?=.*[a-f])[0-9a-f]{7,40})(\s+.+)$/i
const MARKDOWN_LINK_EXACT_RE = /^\[([^\]]+)\]\(([^)\s]+)\)$/
const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|\bstash@\{\d+\})/g
const STASH_TEXT_RE = /(\bstash@\{\d+\})/g
const BRANCH_DELIM_RE = /([\s,，。；;：:（）()[\]【】「」"'<>、]+)/

const JSON_SUFFIX_RE = /(\{\s*"(?:ok|total|matching|returned|items|error|data)"\s*:[\s\S]*)$/

type BranchLookupTarget = { section: 'local' | 'remote'; name: string }

function locateChipClassName(inlineCode: boolean, bold: boolean, neutral = false): string {
  if (neutral) {
    return inlineCode
      ? 'mx-0.5 inline m-0 border-0 bg-[var(--overlay-10)] rounded px-1.5 py-0.5 text-left whitespace-normal break-words [overflow-wrap:anywhere] [box-decoration-clone] [font-size:inherit] [line-height:inherit] align-baseline font-medium text-ink underline decoration-ink/35 decoration-from-font underline-offset-2 hover:bg-[var(--overlay-12)] hover:decoration-ink transition-colors cursor-pointer'
      : `inline m-0 border-0 bg-transparent p-0 text-left whitespace-normal break-words [overflow-wrap:anywhere] [font-size:inherit] [line-height:inherit] align-baseline ${bold ? 'font-semibold' : 'font-medium'} text-ink underline decoration-ink/35 decoration-from-font underline-offset-2 hover:text-ink/80 hover:decoration-ink transition-colors cursor-pointer`
  }
  return inlineCode
    ? 'mx-0.5 inline m-0 border-0 bg-accent/12 rounded px-1.5 py-0.5 text-left whitespace-normal break-words [overflow-wrap:anywhere] [box-decoration-clone] [font-size:inherit] [line-height:inherit] align-baseline font-medium text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:bg-accent/20 hover:decoration-accent transition-colors cursor-pointer'
    : `inline m-0 border-0 bg-transparent p-0 text-left whitespace-normal break-words [overflow-wrap:anywhere] [font-size:inherit] [line-height:inherit] align-baseline ${bold ? 'font-semibold' : 'font-medium'} text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:text-accent/85 hover:decoration-accent transition-colors cursor-pointer`
}

function triggerSidebarLocate(spotlight: ReturnType<typeof useOptionalSpotlight>, section: 'local' | 'remote' | 'stash', id: string) {
  if (spotlight?.locateSidebarItem) {
    spotlight.locateSidebarItem(section, id)
  } else if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section, id } }))
  }
}

function triggerCommitLocate(spotlight: ReturnType<typeof useOptionalSpotlight>, hash: string) {
  const cleanHash = hash.trim()
  if (!cleanHash) return
  const needle = cleanHash.toLowerCase()
  const existing = spotlight?.targets?.find((target) => {
    const th = target.hash.toLowerCase()
    const ts = target.shortHash.toLowerCase()
    return th === needle || ts === needle || (needle.length >= 6 && (th.startsWith(needle) || needle.startsWith(th)))
  })
  if (existing && spotlight?.focusTarget) {
    spotlight.focusTarget(existing.hash)
    return
  }
  if (spotlight?.setSpotlightTargets) {
    const shortHash = cleanHash.slice(0, 7)
    spotlight.setSpotlightTargets([
      {
        hash: cleanHash,
        shortHash,
        role: 'primary',
        evidenceGrade: 'Fact',
        reason: shortHash,
      },
    ])
    return
  }
  if (spotlight?.focusTarget) {
    spotlight.focusTarget(cleanHash)
  } else if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yggit:locate_commit', { detail: { hash: cleanHash } }))
  }
}

function resolveBranchToken(token: string, branchLookup?: Map<string, BranchLookupTarget>): { match: BranchLookupTarget; suffix: string } | null {
  if (!branchLookup || branchLookup.size === 0 || !token) return null
  const exact = branchLookup.get(token)
  if (exact) return { match: exact, suffix: '' }
  if (token.length > 1 && /[.,:;]$/.test(token)) {
    const trimmed = token.slice(0, -1)
    const hit = branchLookup.get(trimmed)
    if (hit) return { match: hit, suffix: token.slice(-1) }
  }
  return null
}

function isRawJsonLikeLine(line: string): boolean {
  const trimmed = line.trim()
  return (trimmed.startsWith('{') || trimmed.startsWith('[')) && /"[^"]+"\s*:/.test(trimmed)
}

function renderInlineWithOptionalJsonSuffix(text: string): React.ReactNode {
  const match = JSON_SUFFIX_RE.exec(text)
  if (!match || match.index <= 0) {
    return <InlineFormatted text={text} />
  }
  const prefix = text.slice(0, match.index)
  const jsonPart = match[1]
  return (
    <>
      <InlineFormatted text={prefix} />
      <code className="font-mono text-[11px] text-ink-soft break-all whitespace-pre-wrap">{jsonPart}</code>
    </>
  )
}

function StashLocateChip({ stashId, bold = false, inlineCode = false }: { stashId: string; bold?: boolean; inlineCode?: boolean }) {
  const t = useT()
  const spotlight = useOptionalSpotlight()
  const lineTone = useContext(LineToneContext)
  const resolvedStash = spotlight?.sidebarStashesMap?.get(stashId)
  const displayName = resolvedStash?.subject?.trim() || stashId
  const isDeleted =
    spotlight?.isSidebarTargetDeleted?.({
      section: 'stash',
      id: stashId,
      role: 'related',
      evidenceGrade: 'Fact',
      reason: '',
    }) ?? false
  const deletedLabel = t('gitAgent.sidebarSpotlightDeleted') || 'Deleted'
  const deletedTooltip = t('gitAgent.sidebarSpotlightDeletedTooltip') || 'Target has been deleted and cannot be located'
  const ariaLabel = isDeleted ? `${stashId} (${deletedLabel})` : t('gitAgent.locateStashTooltip', { stash: stashId }) || `Locate ${stashId} in Stash panel`
  const tooltipNode = isDeleted ? deletedTooltip : resolvedStash ? <StashTooltipContent stash={resolvedStash} /> : ariaLabel

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (isDeleted) return
    if (hasTextSelectionInside(e.currentTarget)) return
    e.stopPropagation()
    triggerSidebarLocate(spotlight, 'stash', stashId)
  }

  return (
    <Tooltip content={tooltipNode} placement="top">
      <button
        type="button"
        disabled={isDeleted}
        onClick={handleClick}
        className={
          isDeleted
            ? 'inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-line/60 bg-panel-2/60 px-1 py-0.5 text-[11px] font-mono text-ink-soft/75 line-through cursor-not-allowed opacity-75'
            : locateChipClassName(inlineCode, bold, lineTone !== 'default')
        }
        aria-label={ariaLabel}
      >
        <span className="break-words [overflow-wrap:anywhere]">{displayName}</span>
        {isDeleted ? <span className="no-underline text-[10px] font-sans text-fail">({deletedLabel})</span> : null}
      </button>
    </Tooltip>
  )
}

function BranchLocateChip({ branchName, section, bold = false, inlineCode = false }: { branchName: string; section: 'local' | 'remote'; bold?: boolean; inlineCode?: boolean }) {
  const t = useT()
  const spotlight = useOptionalSpotlight()
  const lineTone = useContext(LineToneContext)
  const isDeleted =
    spotlight?.isSidebarTargetDeleted?.({
      section,
      id: branchName,
      role: 'related',
      evidenceGrade: 'Fact',
      reason: '',
    }) ?? false
  const deletedLabel = t('gitAgent.sidebarSpotlightDeleted') || 'Deleted'
  const deletedTooltip = t('gitAgent.sidebarSpotlightDeletedTooltip') || 'Target has been deleted and cannot be located'
  const ariaLabel = isDeleted ? `${branchName} (${deletedLabel})` : t('gitAgent.locateBranchTooltip', { branch: branchName }) || `Focus branch ${branchName} in sidebar`

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (isDeleted) return
    if (hasTextSelectionInside(e.currentTarget)) return
    e.stopPropagation()
    triggerSidebarLocate(spotlight, section, branchName)
  }

  return (
    <Tooltip content={isDeleted ? deletedTooltip : ariaLabel} placement="top">
      <button
        type="button"
        disabled={isDeleted}
        onClick={handleClick}
        className={
          isDeleted
            ? 'inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-line/60 bg-panel-2/60 px-1 py-0.5 text-[11px] font-mono text-ink-soft/75 line-through cursor-not-allowed opacity-75'
            : locateChipClassName(inlineCode, bold, lineTone !== 'default')
        }
        aria-label={ariaLabel}
      >
        <span className="break-words [overflow-wrap:anywhere]">{branchName}</span>
        {isDeleted ? <span className="no-underline text-[10px] font-sans text-fail">({deletedLabel})</span> : null}
      </button>
    </Tooltip>
  )
}

function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter()
  } catch {
    return null
  }
}

function classifySafeHref(rawHref: string): { kind: 'internal' | 'external'; href: string } | null {
  const trimmed = rawHref.trim()
  if (!trimmed) return null
  // Allow same-origin internal paths while blocking protocol-relative `//...`
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { kind: 'internal', href: trimmed }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return { kind: 'external', href: parsed.toString() }
    }
  } catch {
    // Reject invalid URLs or unsafe schemes (e.g. javascript:, data:)
  }
  return null
}

function MarkdownSafeLink({ label, href }: { label: string; href: string }) {
  const router = useOptionalRouter()
  const modeHref = useModeHref()
  const safe = classifySafeHref(href)

  if (!safe) {
    return <span>{`[${label}](${href})`}</span>
  }

  if (safe.kind === 'external') {
    return (
      <a href={safe.href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={locateChipClassName(false, false)}>
        <span>{label}</span>
      </a>
    )
  }

  const stripped = stripLocalPrefix(safe.href)
  const shouldScopeToMode = /^\/(?:workdesk|git|settings|import|privacy|admin)(?:\/|$|\?)/.test(stripped) || stripped === '/'
  const resolvedHref = shouldScopeToMode ? modeHref(safe.href) : safe.href
  const isProjectLink = /^\/git(?:\/|$|\?)/.test(stripped)

  const handleInternalClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (hasTextSelectionInside(e.currentTarget)) return
    e.preventDefault()
    e.stopPropagation()
    if (router) {
      router.push(resolvedHref)
    } else if (typeof window !== 'undefined') {
      window.location.assign(resolvedHref)
    }
  }

  return (
    <a
      href={resolvedHref}
      onClick={handleInternalClick}
      className={
        isProjectLink
          ? 'inline-flex max-w-full min-w-0 items-center gap-1 border-0 bg-transparent p-0 text-left align-baseline font-medium text-accent underline decoration-accent/40 decoration-from-font underline-offset-2 hover:text-accent/85 hover:decoration-accent transition-colors cursor-pointer'
          : locateChipClassName(false, false)
      }
    >
      {isProjectLink && <LuFolderGit2 className="size-3 shrink-0 text-accent/85" aria-hidden="true" />}
      <span>{label}</span>
    </a>
  )
}

function CommitLocateChip({ hash, bold = false, inlineCode = false }: { hash: string; bold?: boolean; inlineCode?: boolean }) {
  const t = useT()
  const router = useOptionalRouter()
  const agent = useOptionalAgent()
  const spotlight = useOptionalSpotlight()
  const projectCtx = useContext(ProjectHintsContext)
  const sourceRepo = useContext(MessageRepoContext)
  const activeRepo = agent?.activeRepo
  const projectLookup = projectCtx.combined ?? spotlight?.sidebarProjectLookup
  const matchedProject = useMemo(() => resolveSourceRepoProject(sourceRepo, projectLookup), [sourceRepo, projectLookup])
  const sameRepo = !sourceRepo || (Boolean(activeRepo) && doesRepoMatchActive(sourceRepo, activeRepo, projectLookup))
  const projectDisplayName = matchedProject?.name || sourceRepo?.split(/[/\\]/).filter(Boolean).pop() || sourceRepo || ''
  const shortLabel = hash.length > 10 ? hash.slice(0, 7) : hash
  const ariaLabel =
    sourceRepo && !sameRepo && projectDisplayName
      ? (t('gitAgent.locateCommitInProjectTooltip', { project: projectDisplayName, commit: shortLabel }) || `Switch to ${projectDisplayName} and jump to commit ${shortLabel}`)
          .replace('{project}', projectDisplayName)
          .replace('{commit}', shortLabel)
      : t('gitAgent.locateCommitTooltip', { commit: shortLabel }) || `Jump to commit ${shortLabel}`

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (hasTextSelectionInside(e.currentTarget)) return
    e.stopPropagation()
    const pathname = typeof window !== 'undefined' ? window.location.pathname : ''
    const onGitPage = stripLocalPrefix(pathname).startsWith('/git')
    if (onGitPage && sameRepo) {
      triggerCommitLocate(spotlight, hash)
      return
    }
    if (sourceRepo) {
      const mode = driverModeFromPathname(pathname)
      const targetRepoRef = mode === 'local' ? matchedProject?.localPath || sourceRepo : matchedProject?.httpsUrl || matchedProject?.localPath || sourceRepo
      if (onGitPage && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('yggit:open_project', {
            detail: { target: targetRepoRef, locate: hash, spotlight: true },
          })
        )
        return
      }
      const targetHref = matchedProject ? resolveProjectNavigationHref(matchedProject, mode, { hash }) : makeShareUrl(sourceRepo, { mode, hash })
      if (router) {
        router.push(targetHref)
      } else if (typeof window !== 'undefined') {
        window.location.assign(targetHref)
      }
      return
    }
    triggerCommitLocate(spotlight, hash)
  }

  return (
    <Tooltip content={ariaLabel} placement="top">
      <button type="button" onClick={handleClick} className={`${locateChipClassName(inlineCode, bold)} font-mono`} aria-label={ariaLabel}>
        <span>{hash}</span>
      </button>
    </Tooltip>
  )
}

function isCommitHashToken(token: string, prevDelim?: string, nextDelim?: string): boolean {
  if (!COMMIT_HASH_EXACT_RE.test(token)) return false
  if (prevDelim?.endsWith('[') && nextDelim?.startsWith(']')) return true
  return COMMIT_HASH_WITH_ALPHA_RE.test(token)
}

function TextWithInteractiveRefs({ text, bold = false }: { text: string; bold?: boolean }) {
  const spotlight = useOptionalSpotlight()
  const projectCtx = useContext(ProjectHintsContext)
  const lineTone = useContext(LineToneContext)
  const branchLookup = spotlight?.sidebarBranchLookup
  const chunks = useMemo(() => text.split(STASH_TEXT_RE).filter(Boolean), [text])
  const chipToneOverride = lineTone === 'fail' ? 'fail' : lineTone === 'warn' ? 'warn' : undefined

  const renderPlain = (keyPrefix: string, segment: string) => {
    const parts = segment.split(BRANCH_DELIM_RE).filter(Boolean)
    return parts.map((part, pIdx) => {
      const explicitProjectHit = resolveProjectToken(part, projectCtx.explicit, { explicitMarkup: true })
      if (explicitProjectHit) {
        return (
          <React.Fragment key={`${keyPrefix}-${pIdx}`}>
            <ProjectLocateChip project={explicitProjectHit.match} bold={bold} tone={explicitProjectHit.match.status ? undefined : chipToneOverride} />
            {explicitProjectHit.suffix}
          </React.Fragment>
        )
      }
      const resolved = resolveBranchToken(part, branchLookup)
      if (resolved) {
        return (
          <React.Fragment key={`${keyPrefix}-${pIdx}`}>
            <BranchLocateChip branchName={resolved.match.name} section={resolved.match.section} bold={bold} />
            {resolved.suffix}
          </React.Fragment>
        )
      }
      const catalogProjectHit = resolveProjectToken(part, projectCtx.combined, { explicitMarkup: bold })
      if (catalogProjectHit) {
        return (
          <React.Fragment key={`${keyPrefix}-${pIdx}`}>
            <ProjectLocateChip project={catalogProjectHit.match} bold={bold} tone={catalogProjectHit.match.status ? undefined : chipToneOverride} />
            {catalogProjectHit.suffix}
          </React.Fragment>
        )
      }
      if (isCommitHashToken(part, parts[pIdx - 1], parts[pIdx + 1])) {
        return <CommitLocateChip key={`${keyPrefix}-${pIdx}`} hash={part} bold={bold} />
      }
      return bold ? (
        <strong key={`${keyPrefix}-${pIdx}`} className={`font-semibold ${lineTone === 'fail' ? 'text-fail' : lineTone === 'warn' ? 'text-warn' : 'text-ink'}`}>
          {part}
        </strong>
      ) : (
        <span key={`${keyPrefix}-${pIdx}`}>{part}</span>
      )
    })
  }

  return <>{chunks.map((chunk, idx) => (STASH_REF_EXACT_RE.test(chunk) ? <StashLocateChip key={idx} stashId={chunk} bold={bold} /> : renderPlain(`seg-${idx}`, chunk)))}</>
}

/** Formats inline bold, inline code, and clickable stash / branch / project / commit locate chips. */
function InlineFormatted({ text }: { text: string }) {
  const spotlight = useOptionalSpotlight()
  const projectCtx = useContext(ProjectHintsContext)
  const lineTone = useContext(LineToneContext)
  const branchLookup = spotlight?.sidebarBranchLookup
  const tokens = useMemo(() => text.split(INLINE_TOKEN_RE).filter(Boolean), [text])
  const chipToneOverride = lineTone === 'fail' ? 'fail' : lineTone === 'warn' ? 'warn' : undefined

  return (
    <>
      {tokens.map((token, idx) => {
        if (token.startsWith('`') && token.endsWith('`')) {
          const inner = token.slice(1, -1)
          const trimmedInner = inner.trim()
          if (STASH_REF_EXACT_RE.test(trimmedInner)) {
            return <StashLocateChip key={idx} stashId={trimmedInner} inlineCode />
          }
          const explicitProjectHit = resolveProjectToken(trimmedInner, projectCtx.explicit, { explicitMarkup: true })
          if (explicitProjectHit) {
            return <ProjectLocateChip key={idx} project={explicitProjectHit.match} inlineCode tone={explicitProjectHit.match.status ? undefined : chipToneOverride} />
          }
          const branchHit = branchLookup?.get(trimmedInner)
          if (branchHit) {
            return <BranchLocateChip key={idx} branchName={branchHit.name} section={branchHit.section} inlineCode />
          }
          const catalogProjectHit = resolveProjectToken(trimmedInner, projectCtx.combined, { explicitMarkup: true })
          if (catalogProjectHit) {
            return <ProjectLocateChip key={idx} project={catalogProjectHit.match} inlineCode tone={catalogProjectHit.match.status ? undefined : chipToneOverride} />
          }
          if (COMMIT_HASH_EXACT_RE.test(trimmedInner) && !/^20\d{6}$/.test(trimmedInner)) {
            return <CommitLocateChip key={idx} hash={trimmedInner} inlineCode />
          }
          const leadingCommitMatch = COMMIT_CODE_LEADING_HASH_RE.exec(trimmedInner)
          if (leadingCommitMatch && !/^20\d{6}$/i.test(leadingCommitMatch[1])) {
            return (
              <span key={idx} className="inline">
                <CommitLocateChip hash={leadingCommitMatch[1]} inlineCode />
                <code className={`rounded bg-[var(--overlay-10)] px-1 py-0.5 font-mono text-[11px] font-medium mx-0.5 ${lineTone !== 'default' ? 'text-ink' : 'text-accent'}`}>
                  {leadingCommitMatch[2].trimStart()}
                </code>
              </span>
            )
          }
          return (
            <code
              key={idx}
              className={`rounded bg-[var(--overlay-10)] px-1 py-0.5 font-mono text-[11px] font-medium mx-0.5 ${lineTone !== 'default' ? 'text-ink' : 'text-accent'}`}
            >
              {inner}
            </code>
          )
        }
        if (token.startsWith('**') && token.endsWith('**')) {
          return <TextWithInteractiveRefs key={idx} text={token.slice(2, -2)} bold />
        }
        const mdLinkMatch = MARKDOWN_LINK_EXACT_RE.exec(token)
        if (mdLinkMatch) {
          return <MarkdownSafeLink key={idx} label={mdLinkMatch[1]} href={mdLinkMatch[2]} />
        }
        if (STASH_REF_EXACT_RE.test(token)) {
          return <StashLocateChip key={idx} stashId={token} />
        }
        return <TextWithInteractiveRefs key={idx} text={token} />
      })}
    </>
  )
}

const TABLE_SEPARATOR_CELL_RE = /^:?-{2,}:?$/

type TableAlignment = 'left' | 'center' | 'right'

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  let inCode = false
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|'
      i += 1
      continue
    }
    if (ch === '`') {
      inCode = !inCode
      current += ch
      continue
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

function parseTableSeparatorAlignments(line: string): TableAlignment[] | null {
  if (!line.includes('|')) return null
  const cells = splitMarkdownTableRow(line)
  if (cells.length === 0) return null
  const alignments: TableAlignment[] = []
  for (const cell of cells) {
    if (!TABLE_SEPARATOR_CELL_RE.test(cell)) return null
    if (cell.startsWith(':') && cell.endsWith(':')) alignments.push('center')
    else if (cell.endsWith(':')) alignments.push('right')
    else alignments.push('left')
  }
  return alignments
}

function tryParseMarkdownTable(lines: string[], startIndex: number): { headers: string[]; alignments: TableAlignment[]; rows: string[][]; nextIndex: number } | null {
  if (startIndex + 1 >= lines.length) return null
  const headerLine = lines[startIndex]
  const separatorLine = lines[startIndex + 1]
  if (!headerLine.includes('|')) return null
  const alignments = parseTableSeparatorAlignments(separatorLine)
  if (!alignments) return null
  const headers = splitMarkdownTableRow(headerLine)
  if (headers.length !== alignments.length) return null
  const rows: string[][] = []
  let cursor = startIndex + 2
  while (cursor < lines.length) {
    const rowLine = lines[cursor]
    if (!rowLine.trim() || !rowLine.includes('|') || isRawJsonLikeLine(rowLine)) break
    rows.push(splitMarkdownTableRow(rowLine))
    cursor += 1
  }
  return { headers, alignments, rows, nextIndex: cursor }
}

/** Formats LLM responses with markdown parsing (including GFM tables) and clickable stash / branch / project / commit references. */
export function AgentFormattedMessage({ content, projectHints, sourceRepo }: { content: string; projectHints?: ReadonlyArray<SpotlightProjectTarget>; sourceRepo?: string }) {
  const spotlight = useOptionalSpotlight()
  const projectCtxValue = useMemo(() => {
    const explicit = projectHints?.length ? mergeProjectLookups(undefined, projectHints) : undefined
    const combined = mergeProjectLookups(spotlight?.sidebarProjectLookup, projectHints)
    return { explicit, combined }
  }, [spotlight?.sidebarProjectLookup, projectHints])

  const parts = useMemo(() => {
    const lines = content.split('\n')
    const nodes: React.ReactNode[] = []
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const parsedTable = tryParseMarkdownTable(lines, index)
      if (parsedTable) {
        nodes.push(
          <div key={`table-${index}`} className="my-1.5 w-full min-w-0 overflow-x-auto rounded-lg border border-line bg-panel">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="border-b border-line bg-panel-2/70">
                <tr>
                  {parsedTable.headers.map((headerCell, cellIdx) => (
                    <th key={cellIdx} style={{ textAlign: parsedTable.alignments[cellIdx] ?? 'left' }} className="whitespace-nowrap px-2 py-1.5 font-semibold text-ink">
                      <InlineFormatted text={headerCell} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {parsedTable.rows.map((row, rowIdx) => (
                  <tr key={rowIdx} className="align-top transition-colors hover:bg-[var(--overlay-04)]">
                    {parsedTable.headers.map((_, cellIdx) => (
                      <td key={cellIdx} style={{ textAlign: parsedTable.alignments[cellIdx] ?? 'left' }} className="px-2 py-1.5 text-ink break-words [overflow-wrap:anywhere]">
                        <InlineFormatted text={row[cellIdx] ?? ''} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
        index = parsedTable.nextIndex - 1
        continue
      }
      if (isRawJsonLikeLine(line)) {
        nodes.push(
          <p key={index} className="my-0.5 font-mono text-[11px] text-ink-soft break-all whitespace-pre-wrap">
            {line}
          </p>
        )
        continue
      }
      const { tone, statusIcon } = inferLineStatus(line, projectCtxValue.explicit)
      const wrapTone = (node: React.ReactNode) =>
        tone === 'default' ? (
          node
        ) : (
          <LineToneContext.Provider key={index} value={tone}>
            {node}
          </LineToneContext.Provider>
        )
      if (/^[-*]\s+/.test(line)) {
        nodes.push(
          wrapTone(
            statusIcon ? (
              <li key={index} data-batch-status={statusIcon} className="ml-0.5 flex list-none items-start gap-1.5 my-0.5 break-words [overflow-wrap:anywhere]">
                {renderBatchItemStatusIcon(statusIcon)}
                <span className="min-w-0 flex-1">{renderInlineWithOptionalJsonSuffix(line.replace(/^[-*]\s+/, ''))}</span>
              </li>
            ) : (
              <li key={index} className="ml-3.5 list-disc my-0.5 break-words [overflow-wrap:anywhere]">
                {renderInlineWithOptionalJsonSuffix(line.replace(/^[-*]\s+/, ''))}
              </li>
            )
          )
        )
        continue
      }
      if (/^\d+\.\s+/.test(line)) {
        nodes.push(
          wrapTone(
            statusIcon ? (
              <li key={index} data-batch-status={statusIcon} className="ml-3.5 list-decimal my-0.5 break-words [overflow-wrap:anywhere]">
                <span className="inline-flex items-start gap-1.5">
                  {renderBatchItemStatusIcon(statusIcon)}
                  <span className="min-w-0 flex-1">{renderInlineWithOptionalJsonSuffix(line.replace(/^\d+\.\s+/, ''))}</span>
                </span>
              </li>
            ) : (
              <li key={index} className="ml-3.5 list-decimal my-0.5 break-words [overflow-wrap:anywhere]">
                {renderInlineWithOptionalJsonSuffix(line.replace(/^\d+\.\s+/, ''))}
              </li>
            )
          )
        )
        continue
      }
      if (/^#{1,3}\s+/.test(line)) {
        nodes.push(
          wrapTone(
            <p key={index} className="font-semibold text-ink my-1 break-words [overflow-wrap:anywhere]">
              <InlineFormatted text={line.replace(/^#{1,3}\s+/, '')} />
            </p>
          )
        )
        continue
      }
      if (!line.trim()) {
        nodes.push(<div key={index} className="h-1.5" />)
        continue
      }
      nodes.push(
        wrapTone(
          <p key={index} className="my-0.5 break-words [overflow-wrap:anywhere]">
            {renderInlineWithOptionalJsonSuffix(line)}
          </p>
        )
      )
    }
    return nodes
  }, [content, projectCtxValue.explicit])

  return (
    <MessageRepoContext.Provider value={sourceRepo}>
      <ProjectHintsContext.Provider value={projectCtxValue}>
        <div className="min-w-0 space-y-0.5 leading-relaxed break-words [overflow-wrap:anywhere]">{parts}</div>
      </ProjectHintsContext.Provider>
    </MessageRepoContext.Provider>
  )
}
