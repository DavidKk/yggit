'use client'

import type { Dispatch, DragEvent, MouseEvent, MutableRefObject, SetStateAction } from 'react'
import { LuChevronDown, LuChevronRight, LuFolder, LuPencil, LuTrash2 } from 'react-icons/lu'

import type { RemotesMenuAnchor } from '@/components/git/project-menu/ProjectMenuDialogs'
import { ProjectMenuItemRow } from '@/components/git/project-menu/ProjectMenuItemRow'
import type { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, EmptyState, TextInput } from '@/components/sk'
import type { GitProjectView } from '@/lib/git/types'
import { cn } from '@/lib/utils'

const DEFAULT_GROUP_WORK = '工作项目'
const DEFAULT_GROUP_PERSONAL = '个人项目'
const DEFAULT_GROUP_UNGROUPED = '未分类'

export function ProjectMenuFolderSection({
  group,
  items,
  groupCount,
  expanded,
  currentPath,
  highlightedKey,
  isEdge,
  busy,
  draggingId,
  dropTarget,
  setDropTarget,
  expandGroupRef,
  clearExpandTimer,
  onFolderHeaderDragOver,
  onFolderBodyDragOver,
  onProjectDragOver,
  commitDrop,
  onProjectDragStart,
  onProjectDragEnd,
  editingFolder,
  setEditingFolder,
  renameFolderDraft,
  setRenameFolderDraft,
  commitRenameFolder,
  startRenameFolder,
  setOpenGroups,
  requestDeleteFolder,
  handleFolderContextMenu,
  editingLabelProjectId,
  setEditingLabelProjectId,
  projectLabelDraft,
  setProjectLabelDraft,
  commitProjectLabel,
  remotesMenuAnchor,
  setRemotesMenuAnchor,
  setCloneTarget,
  setBindingRemoteProject,
  onOpenTarget,
  onOpenLocalFolder,
  canRemoveProject,
  requestRemoveProject,
  onProjectContextMenu,
  t,
}: {
  group: string
  items: GitProjectView[]
  groupCount: number
  expanded: boolean
  currentPath: string
  highlightedKey: string | null
  isEdge: boolean
  busy: boolean
  draggingId: string
  dropTarget: { group: string; beforeId: string | null } | null
  setDropTarget: Dispatch<SetStateAction<{ group: string; beforeId: string | null } | null>>
  expandGroupRef: MutableRefObject<string | null>
  clearExpandTimer: () => void
  onFolderHeaderDragOver: (event: DragEvent<HTMLElement>, group: string) => void
  onFolderBodyDragOver: (event: DragEvent<HTMLElement>, group: string) => void
  onProjectDragOver: (event: DragEvent<HTMLElement>, group: string, projectId: string) => void
  commitDrop: (event: DragEvent<HTMLElement>, target?: { group: string; beforeId: string | null }) => Promise<void>
  onProjectDragStart: (event: DragEvent<HTMLButtonElement>, id: string) => void
  onProjectDragEnd: () => void
  editingFolder: string | null
  setEditingFolder: Dispatch<SetStateAction<string | null>>
  renameFolderDraft: string
  setRenameFolderDraft: Dispatch<SetStateAction<string>>
  commitRenameFolder: (oldName: string) => Promise<void>
  startRenameFolder: (group: string) => void
  setOpenGroups: Dispatch<SetStateAction<Record<string, boolean>>>
  requestDeleteFolder: (group: string) => Promise<void>
  handleFolderContextMenu: (e: MouseEvent, group: string) => void
  editingLabelProjectId: string | null
  setEditingLabelProjectId: Dispatch<SetStateAction<string | null>>
  projectLabelDraft: string
  setProjectLabelDraft: Dispatch<SetStateAction<string>>
  commitProjectLabel: (id: string) => Promise<void>
  remotesMenuAnchor: RemotesMenuAnchor | null
  setRemotesMenuAnchor: Dispatch<SetStateAction<RemotesMenuAnchor | null>>
  setCloneTarget: Dispatch<SetStateAction<GitProjectView | null>>
  setBindingRemoteProject: Dispatch<SetStateAction<GitProjectView | null>>
  onOpenTarget: (target: string) => void
  onOpenLocalFolder: (e: MouseEvent, localPath?: string) => Promise<void>
  canRemoveProject: boolean
  requestRemoveProject: (project: GitProjectView) => Promise<void>
  onProjectContextMenu: (e: MouseEvent, project: GitProjectView) => void
  t: ReturnType<typeof useT>
}) {
  const droppingFolder = dropTarget?.group === group && dropTarget.beforeId === null && !expanded
  const droppingBody = dropTarget?.group === group && dropTarget.beforeId === null && expanded

  return (
    <section
      className={cn('pb-2', (droppingFolder || droppingBody) && 'bg-[color-mix(in_oklab,var(--accent)_10%,transparent)]')}
      onDragOver={(event) => (expanded ? onFolderBodyDragOver(event, group) : onFolderHeaderDragOver(event, group))}
      onDragLeave={() => {
        if (expandGroupRef.current === group) clearExpandTimer()
        setDropTarget((prev) => (prev?.group === group && prev.beforeId === null ? null : prev))
      }}
      onDrop={(event) => void commitDrop(event, { group, beforeId: null })}
    >
      <div
        data-project-nav-key={`folder:${group}`}
        data-highlighted={highlightedKey === `folder:${group}` ? 'true' : undefined}
        className={cn(
          'group/grp flex h-8 w-full items-center hover:bg-[var(--overlay-06)]',
          highlightedKey === `folder:${group}` && 'bg-[var(--overlay-08)]',
          droppingFolder && 'bg-[color-mix(in_oklab,var(--accent)_16%,transparent)]'
        )}
        onDragOver={(event) => onFolderHeaderDragOver(event, group)}
        onDrop={(event) => void commitDrop(event, { group, beforeId: null })}
        onContextMenu={(e) => handleFolderContextMenu(e, group)}
      >
        {editingFolder === group ? (
          <div className="flex h-8 min-w-0 flex-1 items-center px-2">
            <TextInput
              autoFocus
              unstyled
              type="text"
              value={renameFolderDraft}
              className="h-6 min-w-0 flex-1 rounded border border-accent bg-paper px-2 text-xs text-ink outline-none focus:outline-none focus:ring-0"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameFolderDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void commitRenameFolder(group)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditingFolder(null)
                }
              }}
              onBlur={() => {
                void commitRenameFolder(group)
              }}
            />
          </div>
        ) : (
          <Button
            variant="plain"
            className="h-8 min-w-0 flex-1 justify-start gap-1.5 px-2 font-normal text-ink-soft outline-none focus:outline-none focus-visible:ring-0 hover:enabled:bg-transparent"
            aria-expanded={expanded}
            onClick={() => setOpenGroups((prev) => ({ ...prev, [group]: !(prev[group] !== false) }))}
          >
            {expanded ? <LuChevronDown className="size-3.5 shrink-0" aria-hidden /> : <LuChevronRight className="size-3.5 shrink-0" aria-hidden />}
            <LuFolder className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 truncate whitespace-nowrap text-left">
              {group === DEFAULT_GROUP_WORK
                ? t('git.project.folderWork') || 'Work Projects'
                : group === DEFAULT_GROUP_PERSONAL
                  ? t('git.project.folderPersonal') || 'Personal Projects'
                  : group === DEFAULT_GROUP_UNGROUPED
                    ? t('git.project.folderUngrouped') || 'Ungrouped'
                    : group}
            </span>
            <Badge tone="neutral" size="mini" dot={false} className="shrink-0">
              {groupCount}
            </Badge>
          </Button>
        )}
        {editingFolder !== group ? (
          <div className="flex items-center gap-0.5 pr-1 opacity-0 transition-opacity group-hover/grp:opacity-100">
            <Button
              variant="plain"
              size="icon"
              className="size-6 shrink-0 text-ink-soft outline-none focus:outline-none focus-visible:ring-0 hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-accent"
              aria-label={t('git.project.renameFolder') || 'Rename folder'}
              tooltip={t('git.project.renameFolder') || 'Rename folder'}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                startRenameFolder(group)
              }}
            >
              <LuPencil className="size-3.5" aria-hidden />
            </Button>
            <Button
              variant="plain"
              size="icon"
              className="size-6 shrink-0 text-ink-soft outline-none focus:outline-none focus-visible:ring-0 hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-fail"
              aria-label={t('git.project.deleteFolderAria', { name: group })}
              tooltip={t('git.project.deleteFolderTip')}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                void requestDeleteFolder(group)
              }}
            >
              <LuTrash2 className="size-3.5" aria-hidden />
            </Button>
          </div>
        ) : null}
      </div>
      {expanded
        ? items.map((project, index) => (
            <ProjectMenuItemRow
              key={project.id}
              project={project}
              group={group}
              isLast={index === items.length - 1}
              currentPath={currentPath}
              highlighted={highlightedKey === `project:${project.id}`}
              isEdge={isEdge}
              busy={busy}
              draggingId={draggingId}
              dropTarget={dropTarget}
              editingLabelProjectId={editingLabelProjectId}
              setEditingLabelProjectId={setEditingLabelProjectId}
              projectLabelDraft={projectLabelDraft}
              setProjectLabelDraft={setProjectLabelDraft}
              commitProjectLabel={commitProjectLabel}
              remotesMenuAnchor={remotesMenuAnchor}
              setRemotesMenuAnchor={setRemotesMenuAnchor}
              setCloneTarget={setCloneTarget}
              setBindingRemoteProject={setBindingRemoteProject}
              onOpenTarget={onOpenTarget}
              onOpenLocalFolder={onOpenLocalFolder}
              onRemoveProject={canRemoveProject}
              requestRemoveProject={requestRemoveProject}
              onProjectDragOver={onProjectDragOver}
              commitDrop={commitDrop}
              onProjectDragStart={onProjectDragStart}
              onProjectDragEnd={onProjectDragEnd}
              onProjectContextMenu={onProjectContextMenu}
              t={t}
            />
          ))
        : null}
      {expanded && items.length === 0 ? (
        <EmptyState density="compact" className="px-2 py-3" title={t('git.project.folderEmpty')} message={t('git.project.folderEmptyMsg')} />
      ) : null}
    </section>
  )
}
