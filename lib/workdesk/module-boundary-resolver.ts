export type ModuleArtifactTag = 'dependency_build' | 'contract_schema'

export const MANIFEST_FILENAMES = new Set(['package.json', 'go.mod', 'cargo.toml', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json'])

const GENERIC_PACKAGE_SHELL_KEYS = new Set([
  'root',
  'src',
  'lib',
  'pkg',
  'internal',
  'script',
  'scripts',
  'config',
  'configs',
  'dist',
  'build',
  'hooks',
  'utils',
  '__tests__',
  'tests',
  'test',
])

export function isGenericPackageShellKey(moduleKey: string): boolean {
  const lower = moduleKey.trim().toLowerCase()
  return GENERIC_PACKAGE_SHELL_KEYS.has(lower) || lower === 'app-shell'
}

export function isPureRootMetaOrConfigFile(filePath: string): boolean {
  const clean = filePath.replace(/^\/+|\/+$/g, '')
  if (clean.includes('/')) return false
  const lower = clean.toLowerCase()
  return (
    MANIFEST_FILENAMES.has(lower) ||
    lower.startsWith('.') ||
    /\.(?:md|lock|ya?ml|json|toml)$/i.test(lower) ||
    lower === 'go.sum' ||
    lower === 'dockerfile' ||
    lower === 'makefile' ||
    lower === 'license'
  )
}

/** Global entry & routing shells that must ALWAYS be penetrated rather than becoming leaf modules. */
const ENTRY_ROUTING_CONTAINERS = new Set(['app', 'pages', 'routes', 'router', 'api', 'cmd', 'entrypoints', 'v1', 'v2', 'v3'])

/** Horizontal technical layer directories penetrated to expose vertical feature slices. */
const HORIZONTAL_LAYER_CONTAINERS = new Set([
  'src',
  'lib',
  'pkg',
  'internal',
  'source',
  'server',
  'client',
  'components',
  'hooks',
  'services',
  'views',
  'controllers',
  'handlers',
  'models',
  'store',
  'stores',
  '__tests__',
  'tests',
  'test',
  'spec',
  'e2e',
])

/** Multi-package workspace roots where `<root>/<pkg>` defines a physical child module. */
const WORKSPACE_PACKAGE_ROOTS = new Set(['packages', 'apps', 'crates', 'extensions', 'plugins', 'modules'])

/** Standard JVM/Gradle/Maven source-set folders peeled after `src/` or at repo root. */
const JVM_SOURCE_SETS = new Set(['main', 'test'])
const JVM_LANG_ROOTS = new Set(['java', 'kotlin', 'scala', 'groovy', 'resources'])

/** Reverse-DNS package namespace TLDs (`com/acme/<module>`, `org/apache/<module>`). */
const REVERSE_DNS_TLDS = new Set(['com', 'org', 'net', 'io', 'dev', 'co', 'me', 'ai', 'app', 'cloud', 'tech', 'edu', 'gov'])

function isRouteSyntaxSegment(seg: string): boolean {
  return (seg.startsWith('(') && seg.endsWith(')')) || (seg.startsWith('[') && seg.endsWith(']')) || seg.startsWith('@')
}

export function classifyUniversalArtifactTag(filePath: string): ModuleArtifactTag | null {
  const clean = filePath.replace(/^\/+/, '').toLowerCase()
  const base = clean.split('/').pop() || clean

  if (
    base.endsWith('.proto') ||
    base.endsWith('.graphql') ||
    base.endsWith('.gql') ||
    base === 'schema.prisma' ||
    /openapi|swagger/.test(base) ||
    clean.includes('/migrations/') ||
    clean.startsWith('migrations/') ||
    base.endsWith('.sql')
  ) {
    return 'contract_schema'
  }

  if (
    MANIFEST_FILENAMES.has(base) ||
    base === 'pnpm-lock.yaml' ||
    base === 'package-lock.json' ||
    base === 'yarn.lock' ||
    base === 'cargo.lock' ||
    base === 'go.sum' ||
    base === 'dockerfile' ||
    base === 'makefile' ||
    base === '.gitlab-ci.yml' ||
    clean.startsWith('.github/workflows/') ||
    /^next\.config\./.test(base) ||
    /^tsconfig(\..+)?\.json$/.test(base)
  ) {
    return 'dependency_build'
  }

  return null
}

interface TrieNode {
  children: Map<string, TrieNode>
  directFiles: number
}

function insertTrie(root: TrieNode, dirSegments: string[]): void {
  let curr = root
  for (const seg of dirSegments) {
    let child = curr.children.get(seg)
    if (!child) {
      child = { children: new Map(), directFiles: 0 }
      curr.children.set(seg, child)
    }
    curr = child
  }
  curr.directFiles += 1
}

/**
 * Detect known sub-package manifest directories (`packages/foo`, `extensions/vscode`, etc.)
 * from all observed file paths in the repository sample.
 */
export function detectManifestBoundaries(allPaths: Iterable<string>): Set<string> {
  const boundaries = new Set<string>()
  for (const raw of allPaths) {
    const parts = raw
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
    if (parts.length < 2) continue
    const fileName = parts[parts.length - 1]!.toLowerCase()
    if (MANIFEST_FILENAMES.has(fileName)) {
      boundaries.add(parts.slice(0, -1).join('/'))
    }
    if (WORKSPACE_PACKAGE_ROOTS.has(parts[0]!.toLowerCase()) && parts.length >= 2) {
      boundaries.add(`${parts[0]}/${parts[1]}`)
    }
  }
  return boundaries
}

/**
 * Detect route-mode mirror prefixes under `app/` or `pages/` (e.g. `app/(workspace)/local/{git,workdesk,settings}`
 * where `local`'s child directories are a subset of sibling route directories `{git,workdesk,settings}`).
 */
function detectRouteMirrorPrefixes(allPaths: Iterable<string>): Set<string> {
  const childrenByParent = new Map<string, Set<string>>()
  for (const raw of allPaths) {
    const rawParts = raw
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
    if (rawParts.length < 3) continue
    const firstLower = rawParts[0]!.toLowerCase()
    if (firstLower !== 'app' && firstLower !== 'pages') continue
    const dirParts = rawParts.slice(0, -1).filter((seg) => !isRouteSyntaxSegment(seg))
    for (let i = 0; i < dirParts.length - 1; i += 1) {
      const parentKey = dirParts
        .slice(0, i + 1)
        .join('/')
        .toLowerCase()
      const childSeg = dirParts[i + 1]!.toLowerCase()
      const set = childrenByParent.get(parentKey) || new Set<string>()
      set.add(childSeg)
      childrenByParent.set(parentKey, set)
    }
  }

  const mirrorSegments = new Set<string>(['local', 'locale'])
  for (const [parentKey, siblings] of childrenByParent.entries()) {
    for (const candidate of siblings) {
      const subChildren = childrenByParent.get(`${parentKey}/${candidate}`)
      if (!subChildren || subChildren.size === 0) continue
      let overlap = 0
      for (const grandChild of subChildren) {
        if (siblings.has(grandChild) && grandChild !== candidate) overlap += 1
      }
      if (overlap >= 1 && overlap === subChildren.size) {
        mirrorSegments.add(candidate)
      }
    }
  }
  return mirrorSegments
}

export interface ModuleBoundaryContext {
  manifestBoundaries: Set<string>
  routeMirrorPrefixes: Set<string>
  dirTrie: TrieNode
}

export function buildModuleBoundaryContext(allPaths: Iterable<string>): ModuleBoundaryContext {
  const list = Array.from(allPaths)
  const manifestBoundaries = detectManifestBoundaries(list)
  const routeMirrorPrefixes = detectRouteMirrorPrefixes(list)
  const dirTrie: TrieNode = { children: new Map(), directFiles: 0 }

  for (const raw of list) {
    const parts = raw
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
    if (parts.length > 1) {
      insertTrie(dirTrie, parts.slice(0, -1))
    } else if (parts.length === 1) {
      dirTrie.directFiles += 1
    }
  }

  return { manifestBoundaries, routeMirrorPrefixes, dirTrie }
}

/**
 * Extract the universal semantic module key for a single file path using:
 * 1) Physical manifest boundaries (`packages/ui`, `extensions/vscode`)
 * 2) Entry/routing & horizontal layer penetration (`app/(workspace)/local/workdesk/...` -> `workdesk`, `app/api/team/...` -> `team`)
 * 3) Entry root shell isolation (`app/layout.tsx`, `app/globals.css` -> `app-shell`)
 * 4) Trie single-chain zero-entropy prefix compression (`src/main/java/com/acme/billing/...` -> `billing`)
 */
export function resolvePerceivedModuleKey(filePath: string, ctx: ModuleBoundaryContext): string {
  const clean = filePath.replace(/^\/+|\/+$/g, '')
  if (!clean) return 'root'
  const parts = clean.split('/').filter(Boolean)
  if (parts.length <= 1) return 'root'

  const dirParts = parts.slice(0, -1)

  // Stage 1: Longest matching physical manifest / workspace package boundary
  for (let len = Math.min(dirParts.length, 3); len >= 1; len -= 1) {
    const prefix = dirParts.slice(0, len).join('/')
    if (ctx.manifestBoundaries.has(prefix)) {
      return prefix
    }
  }

  const rootLower = dirParts[0]!.toLowerCase()
  const isEntryRoot = ENTRY_ROUTING_CONTAINERS.has(rootLower)

  // Stage 2: Peel horizontal technical layers, entry containers, route syntax groups, and mirror route prefixes
  let idx = 0
  let penetratedEntry = false
  while (idx < dirParts.length) {
    const seg = dirParts[idx]!
    const lower = seg.toLowerCase()
    if (isRouteSyntaxSegment(seg)) {
      idx += 1
      continue
    }
    if (ENTRY_ROUTING_CONTAINERS.has(lower)) {
      penetratedEntry = true
      idx += 1
      continue
    }
    if (penetratedEntry && ctx.routeMirrorPrefixes.has(lower) && idx + 1 < dirParts.length) {
      idx += 1
      continue
    }
    if (HORIZONTAL_LAYER_CONTAINERS.has(lower) && idx + 1 < dirParts.length) {
      idx += 1
      continue
    }
    if (JVM_SOURCE_SETS.has(lower) && idx + 2 < dirParts.length && JVM_LANG_ROOTS.has(dirParts[idx + 1]!.toLowerCase())) {
      idx += 2
      continue
    }
    if (JVM_LANG_ROOTS.has(lower) && idx + 1 < dirParts.length) {
      idx += 1
      continue
    }
    if (REVERSE_DNS_TLDS.has(lower) && idx + 2 < dirParts.length) {
      idx += 2
      continue
    }
    break
  }

  // Files sitting directly under `app/` or `pages/` (e.g. `app/layout.tsx`, `app/globals.css`)
  if (idx >= dirParts.length) {
    if (isEntryRoot) return 'app-shell'
    return dirParts[dirParts.length - 1]!
  }

  // Stage 3: Repo-root zero-entropy wrapper spine compression (for arbitrary custom deep wrappers when Stage 2 did not already peel a layer)
  if (idx === 0 && ctx.dirTrie.children.size === 1 && ctx.dirTrie.directFiles === 0) {
    let cursor: TrieNode | undefined = ctx.dirTrie
    let hops = 0
    while (idx + 1 < dirParts.length && hops < 4 && cursor && cursor.children.size === 1 && cursor.directFiles === 0) {
      const nextNode = cursor.children.get(dirParts[idx]!)
      if (!nextNode || nextNode.directFiles > 0) break
      idx += 1
      hops += 1
      cursor = nextNode
    }
  }

  const resolved = dirParts[idx]!
  if (isRouteSyntaxSegment(resolved)) {
    return isEntryRoot ? 'app-shell' : 'root'
  }
  return resolved
}
