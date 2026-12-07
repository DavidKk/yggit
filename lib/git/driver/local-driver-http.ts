import { buildLocalDriverError } from '@/lib/git/recovery-types'
import type { GitProjectCatalog, GitProjectView } from '@/lib/git/types'

export async function postLocalCommitAction(payload: Record<string, unknown>, fallbackError: string, fallbackSuccess: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/git/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: unknown }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, data.message || fallbackError)
  }
  return { ok: true, message: data.message || fallbackSuccess }
}

export async function postLocalSyncAction(payload: Record<string, unknown>, fallbackError: string, fallbackSuccess: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/git/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: unknown }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, fallbackError)
  }
  return { ok: true, message: data.message || fallbackSuccess }
}

export async function postLocalCatalogAction(payload: Record<string, unknown>, fallbackError: string): Promise<GitProjectCatalog> {
  const res = await fetch('/api/git/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json()) as { ok?: boolean; message?: string; error?: string; projects?: GitProjectView[]; folders?: string[] }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, fallbackError)
  }
  return {
    projects: data.projects || [],
    folders: data.folders || [],
  }
}

export async function postLocalWorktreeAction<T extends Record<string, unknown> = Record<string, never>>(
  payload: Record<string, unknown>,
  fallbackError: string,
  fallbackSuccess: string
): Promise<{ ok: boolean; message: string } & Partial<T>> {
  const res = await fetch('/api/git/worktree', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string } & Partial<T>
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, data.message || fallbackError)
  }
  return {
    ...data,
    ok: true,
    message: data.message || fallbackSuccess,
  }
}
