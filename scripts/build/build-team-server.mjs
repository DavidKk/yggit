#!/usr/bin/env node
/**
 * Bundles the 100% Headless Yggit Team Server (`services/team-server/entry.ts` + pure-JS `pg`)
 * into a zero-`node_modules`, single-file Node ESM bundle (`dist/team-server/yggit-team-server.mjs`).
 * Excludes all Next.js, React, Monaco, Shiki, ONNX, Transformers, and Sharp bloat.
 */
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import * as esbuild from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const outDir = path.join(root, 'dist', 'team-server')
const outFile = path.join(outDir, 'yggit-team-server.mjs')
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

await esbuild.build({
  entryPoints: [path.join(root, 'services/team-server/entry.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  tsconfig: path.join(root, 'tsconfig.json'),
  minify: true,
  legalComments: 'none',
  // Allow CommonJS `pg` internals (`require('crypto')`, `require('net')`, etc.) inside ESM bundle
  banner: {
    js: "import { createRequire as __yggitCreateRequire } from 'node:module'; const require = __yggitCreateRequire(import.meta.url);",
  },
  plugins: [
    {
      name: 'stub-pg-native',
      setup(build) {
        build.onResolve({ filter: /^pg-native$/ }, () => ({ path: 'pg-native', namespace: 'stub-empty' }))
        build.onLoad({ filter: /.*/, namespace: 'stub-empty' }, () => ({ contents: 'export default null;', loader: 'js' }))
      },
    },
  ],
})

// Strip duplicate shebang if esbuild preserved entry shebang below banner
const rawOut = readFileSync(outFile, 'utf8').replace(/^#!\/usr\/bin\/env node\r?\n/gm, '')
writeFileSync(outFile, `#!/usr/bin/env node\n${rawOut}`, 'utf8')
chmodSync(outFile, 0o755)

writeFileSync(
  path.join(outDir, 'package.json'),
  JSON.stringify(
    {
      name: '@yggit/team-server',
      version: pkg.version || '0.1.0',
      description: 'Headless Yggit Team Server (PostgreSQL + pgvector, Zero Frontend Dependencies)',
      type: 'module',
      bin: {
        'yggit-team-server': './yggit-team-server.mjs',
      },
      engines: {
        node: '>=24.0.0',
      },
    },
    null,
    2
  ) + '\n',
  'utf8'
)

const sizeKb = (statSync(outFile).size / 1024).toFixed(1)
console.log(`[build:server] OK -> ${path.relative(root, outFile)} (${sizeKb} KB, zero external dependencies)`)
