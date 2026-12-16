import {
  buildPatCreationDeepLink,
  classifyCredentialSource,
  findManagedOAuthProvider,
  normalizePlatformOriginInput,
  resolveManagedOAuthProviders,
} from '@/lib/git/platform-auth-registry'

describe('platform-auth-registry: builtin/team definitions, origin normalization & PAT deep links', () => {
  it('normalizes bare domains, HTTPS clone URLs, and SSH SCP/URI clone URLs into clean HTTPS origins', () => {
    expect(normalizePlatformOriginInput('git.inshopline.com', 'gitlab')).toEqual({
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
    })
    expect(normalizePlatformOriginInput('https://git.inshopline.com/shopline/center-1/repo.git', 'gitlab')).toEqual({
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
    })
    expect(normalizePlatformOriginInput('git@git.inshopline.com:shopline/center-1/repo.git', 'gitlab')).toEqual({
      origin: 'https://git.inshopline.com',
      host: 'git.inshopline.com',
    })
    expect(normalizePlatformOriginInput('ssh://git@git.example.com:2222/team/app.git', 'gitlab')).toEqual({
      origin: 'https://git.example.com',
      host: 'git.example.com',
    })
  })

  it('rejects cloud metadata SSRF hosts and embedded URL credentials', () => {
    expect(() => normalizePlatformOriginInput('http://169.254.169.254/latest/meta-data')).toThrow()
    expect(() => normalizePlatformOriginInput('https://user:secret@github.com')).toThrow()
  })

  it('constructs pre-scoped PAT creation deep links for GitHub and GitLab', () => {
    expect(buildPatCreationDeepLink('github', 'https://github.com')).toBe('https://github.com/settings/tokens/new?description=Yggit&scopes=repo%2Cread%3Auser')
    expect(buildPatCreationDeepLink('gitlab', 'git@git.inshopline.com:team/repo.git')).toBe(
      'https://git.inshopline.com/-/user_settings/personal_access_tokens?name=Yggit&scopes=api%2Cwrite_repository'
    )
  })

  it('merges builtin providers with team-provisioned enterprise providers without duplicating public hosts', () => {
    const teamJson = JSON.stringify([
      {
        provider: 'gitlab',
        origin: 'https://git.inshopline.com',
        displayName: 'Shopline GitLab',
        clientId: 'team-gl-client-123',
      },
      // Duplicate github.com entry in team JSON must be ignored in favor of builtin
      {
        provider: 'github',
        origin: 'https://github.com',
        clientId: 'override-attempt',
      },
    ])

    const providers = resolveManagedOAuthProviders(teamJson)
    expect(providers.map((p) => `${p.source}:${p.host}`)).toEqual(['builtin:github.com', 'builtin:gitlab.com', 'team:git.inshopline.com'])

    expect(findManagedOAuthProvider('https://git.inshopline.com/', providers)?.clientId).toBe('team-gl-client-123')
    expect(classifyCredentialSource('https://github.com', providers)).toBe('builtin')
    expect(classifyCredentialSource('https://git.inshopline.com', providers)).toBe('team')
    expect(classifyCredentialSource('https://selfhosted.dev.local', providers)).toBe('custom')
  })
})
