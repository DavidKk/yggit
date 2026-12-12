'use client'

import { LuExternalLink, LuGithub, LuGitlab } from 'react-icons/lu'

import type { PlatformProvider } from '@/lib/git/platform-mr-types'

interface Props {
  provider?: PlatformProvider
  className?: string
}

/**
 * Renders the hosting-platform icon (GitLab or GitHub) for MR/PR external open buttons,
 * falling back to a generic external-link icon if no specific provider is provided.
 */
export function MrProviderIcon({ provider, className = 'size-3.5' }: Props) {
  if (provider === 'gitlab') {
    return <LuGitlab className={className} data-provider="gitlab" aria-hidden="true" />
  }
  if (provider === 'github') {
    return <LuGithub className={className} data-provider="github" aria-hidden="true" />
  }
  return <LuExternalLink className={className} aria-hidden="true" />
}
