import type { GitStash } from './types'

type StashIdentity = Pick<GitStash, 'name' | 'hash'>

export function isStashHidden(hidden: string[], stash: StashIdentity): boolean {
  return hidden.includes(stash.hash) || hidden.includes(stash.name)
}

export function setStashHidden(hidden: string[], stash: StashIdentity, hide: boolean): string[] {
  const otherEntries = hidden.filter((entry) => entry !== stash.name && entry !== stash.hash)
  return hide ? [...otherEntries, stash.hash] : otherEntries
}
