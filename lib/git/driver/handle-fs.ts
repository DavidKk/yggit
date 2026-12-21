import { isBrowserProtectedGitPath } from '@/lib/git/edge-permission'

function createError(code: string, message: string): Error & { code: string } {
  const err = new Error(`${code}: ${message}`) as Error & { code: string }
  err.code = code
  return err
}

function getDomErrorName(error: unknown): string {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name
  }
  if (error instanceof Error) {
    return error.name
  }
  return ''
}

function isPermissionDomError(error: unknown): boolean {
  const name = getDomErrorName(error)
  return name === 'NotAllowedError' || name === 'SecurityError'
}

function isNotFoundError(error: unknown): boolean {
  if (getDomErrorName(error) === 'NotFoundError') return true
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT'
}

function isGitRootDirPath(filepath: string): boolean {
  const parts = filepath.replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean)
  return parts.length > 0 && parts[parts.length - 1] === '.git'
}

function normalizeFsAccessError(error: unknown, operation: string, filepath: string): Error {
  const name = getDomErrorName(error)
  const msg = error instanceof Error ? error.message : String(error)
  if (name === 'NotAllowedError') {
    return createError('EACCES', `PERMISSION_REQUIRED: Write permission needed to ${operation} '${filepath}': ${msg}`)
  }
  if (name === 'SecurityError') {
    if (isBrowserProtectedGitPath(filepath) || (operation === 'create directory' && isGitRootDirPath(filepath))) {
      return createError('EPERM', `GIT_POLICY_BLOCKED: Browser security policy blocks ${operation} on protected Git path '${filepath}': ${msg}`)
    }
    return createError('EACCES', `PERMISSION_REQUIRED: Browser security policy blocked ${operation} on '${filepath}': ${msg}`)
  }
  return error instanceof Error ? error : new Error(msg)
}

const GIT_OBJECTS_CACHE_TTL_MS = 10_000
const LOOSE_OBJECT_PATH_RE = /^\.git\/objects\/([0-9a-f]{2})\/([0-9a-f]{38})$/i

/**
 * Lightweight FileSystem adapter for isomorphic-git built on top of the browser's
 * FileSystemDirectoryHandle (Web File System Access API).
 */
export function createDirectoryHandleFs(rootHandle: FileSystemDirectoryHandle) {
  const dirCache = new Map<string, FileSystemDirectoryHandle>([['', rootHandle]])
  const fileHandleCache = new Map<string, FileSystemFileHandle>()
  const kindCache = new Map<string, 'file' | 'directory'>([['', 'directory']])
  const gitObjectsDirCache = new Map<string, { at: number; entries: string[]; entrySet: Set<string> }>()

  function clearCache() {
    dirCache.clear()
    dirCache.set('', rootHandle)
    fileHandleCache.clear()
    kindCache.clear()
    kindCache.set('', 'directory')
    gitObjectsDirCache.clear()
  }

  function invalidateGitObjectsDirCache(clean: string) {
    if (clean === '.git' || clean === '.git/objects' || clean.startsWith('.git/objects/')) {
      if (clean === '.git' || clean === '.git/objects') {
        gitObjectsDirCache.clear()
        return
      }
      gitObjectsDirCache.delete(clean)
      const parentSlash = clean.lastIndexOf('/')
      if (parentSlash > 0) gitObjectsDirCache.delete(clean.slice(0, parentSlash))
      gitObjectsDirCache.delete('.git/objects')
    }
  }

  function invalidatePath(filepath: string) {
    const clean = toSegments(filepath).join('/')
    if (!clean) {
      clearCache()
      return
    }
    invalidateGitObjectsDirCache(clean)
    fileHandleCache.delete(clean)
    dirCache.delete(clean)
    kindCache.delete(clean)
    const prefix = `${clean}/`
    for (const key of dirCache.keys()) {
      if (key.startsWith(prefix)) dirCache.delete(key)
    }
    for (const key of fileHandleCache.keys()) {
      if (key.startsWith(prefix)) fileHandleCache.delete(key)
    }
    for (const key of kindCache.keys()) {
      if (key.startsWith(prefix)) kindCache.delete(key)
    }
  }

  function toSegments(filepath: string): string[] {
    return filepath
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s.length > 0 && s !== '.')
  }

  async function resolveDirBySegments(parts: string[], create = false): Promise<FileSystemDirectoryHandle> {
    const key = parts.join('/')
    const cached = dirCache.get(key)
    if (cached) return cached
    // Always walk down from the deepest cached ancestor so we never re-open `.git` with `{ create: true }`.
    let startIdx = 0
    let current = rootHandle
    for (let i = parts.length - 1; i >= 1; i--) {
      const prefix = parts.slice(0, i).join('/')
      const ancestor = dirCache.get(prefix)
      if (ancestor) {
        current = ancestor
        startIdx = i
        break
      }
    }
    for (let i = startIdx; i < parts.length; i++) {
      const prefix = parts.slice(0, i + 1).join('/')
      let nextDir: FileSystemDirectoryHandle | undefined
      try {
        // Probe existing directories with `{ create: false }` first because Chromium blocks
        // `getDirectoryHandle('.git', { create: true })` with SecurityError even when `.git` exists.
        nextDir = await current.getDirectoryHandle(parts[i], { create: false })
      } catch (err) {
        if (isPermissionDomError(err)) {
          throw normalizeFsAccessError(err, 'open directory', prefix)
        }
        if (!create || !isNotFoundError(err)) {
          throw createError('ENOENT', `no such file or directory, opendir '${key}'`)
        }
      }
      if (!nextDir) {
        try {
          nextDir = await current.getDirectoryHandle(parts[i], { create: true })
        } catch (err) {
          if (isPermissionDomError(err)) {
            throw normalizeFsAccessError(err, 'create directory', prefix)
          }
          throw createError('ENOENT', `no such file or directory, opendir '${key}'`)
        }
      }
      current = nextDir
      dirCache.set(prefix, current)
      kindCache.set(prefix, 'directory')
    }
    return current
  }

  async function resolveTarget(filepath: string, createDirs = false): Promise<{ parent: FileSystemDirectoryHandle; name: string; cleanPath: string } | null> {
    const parts = toSegments(filepath)
    if (parts.length === 0) return null
    const parentParts = parts.slice(0, -1)
    let parent: FileSystemDirectoryHandle
    try {
      parent = await resolveDirBySegments(parentParts, createDirs)
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === 'EACCES' || code === 'EPERM') {
        throw err
      }
      throw createError('ENOENT', `no such file or directory, open '${filepath}'`)
    }
    return { parent, name: parts[parts.length - 1], cleanPath: parts.join('/') }
  }

  async function resolveDir(dirpath: string, create = false): Promise<FileSystemDirectoryHandle> {
    return resolveDirBySegments(toSegments(dirpath), create)
  }

  function isGitObjectsDirPath(clean: string): boolean {
    return clean === '.git/objects' || clean.startsWith('.git/objects/')
  }

  async function readDirectoryCached(dirpath: string): Promise<{ entries: string[]; entrySet: Set<string> }> {
    const clean = toSegments(dirpath).join('/')
    if (isGitObjectsDirPath(clean)) {
      const hit = gitObjectsDirCache.get(clean)
      if (hit && Date.now() - hit.at < GIT_OBJECTS_CACHE_TTL_MS) {
        return { entries: hit.entries, entrySet: hit.entrySet }
      }
    }

    const dir = await resolveDir(dirpath)
    const dirWithEntries = dir as unknown as {
      entries?: () => AsyncIterable<[string, FileSystemHandle]>
      keys?: () => AsyncIterable<string>
    }
    const entries: string[] = []
    if (typeof dirWithEntries.entries === 'function') {
      for await (const [name, handle] of dirWithEntries.entries()) {
        entries.push(name)
        const childPath = clean ? `${clean}/${name}` : name
        if (handle.kind === 'directory') {
          dirCache.set(childPath, handle as FileSystemDirectoryHandle)
          kindCache.set(childPath, 'directory')
        } else if (handle.kind === 'file') {
          fileHandleCache.set(childPath, handle as FileSystemFileHandle)
          kindCache.set(childPath, 'file')
        }
      }
    } else {
      for await (const name of (dirWithEntries as { keys: () => AsyncIterable<string> }).keys()) {
        entries.push(name)
      }
    }
    const entrySet = new Set(entries)
    if (isGitObjectsDirPath(clean)) {
      gitObjectsDirCache.set(clean, { at: Date.now(), entries, entrySet })
    }
    return { entries, entrySet }
  }

  async function removeTargetEntry(filepath: string, recursive: boolean): Promise<void> {
    const target = await resolveTarget(filepath)
    if (!target) return
    invalidatePath(filepath)
    try {
      await target.parent.removeEntry(target.name, recursive ? { recursive: true } : undefined)
    } catch (err) {
      if (isPermissionDomError(err)) {
        throw normalizeFsAccessError(err, recursive ? 'remove directory' : 'remove file', target.cleanPath)
      }
      if ((err as { name?: string })?.name === 'NotFoundError') {
        throw createError('ENOENT', `no such file or directory, ${recursive ? 'rmdir' : 'unlink'} '${filepath}'`)
      }
      throw err
    }
  }

  return {
    clearCache,
    invalidatePath,
    promises: {
      async readFile(filepath: string, opts?: unknown): Promise<Uint8Array | string> {
        const cleanFromSegments = toSegments(filepath).join('/')
        const looseMatch = LOOSE_OBJECT_PATH_RE.exec(cleanFromSegments)
        if (looseMatch) {
          // Packed repos miss `.git/objects/xx/yyyy...` on every commit/tree read; verify shard existence once in RAM.
          try {
            const { entrySet: shards } = await readDirectoryCached('/.git/objects')
            if (!shards.has(looseMatch[1])) {
              throw createError('ENOENT', `no such file or directory, open '${filepath}'`)
            }
            const { entrySet: shardFiles } = await readDirectoryCached(`/.git/objects/${looseMatch[1]}`)
            if (!shardFiles.has(looseMatch[2])) {
              throw createError('ENOENT', `no such file or directory, open '${filepath}'`)
            }
          } catch (error) {
            if ((error as { code?: string }).code === 'ENOENT') throw error
          }
        }

        const target = await resolveTarget(filepath)
        if (!target) {
          throw createError('EISDIR', `illegal operation on a directory, read`)
        }
        let fileHandle = fileHandleCache.get(target.cleanPath)
        if (!fileHandle) {
          try {
            fileHandle = await target.parent.getFileHandle(target.name)
            fileHandleCache.set(target.cleanPath, fileHandle)
            kindCache.set(target.cleanPath, 'file')
          } catch (err) {
            if (!looseMatch) invalidatePath(target.cleanPath)
            if (isPermissionDomError(err)) {
              throw normalizeFsAccessError(err, 'read file', target.cleanPath)
            }
            throw createError('ENOENT', `no such file or directory, open '${filepath}'`)
          }
        }
        let file: File
        try {
          file = await fileHandle.getFile()
        } catch (err) {
          fileHandleCache.delete(target.cleanPath)
          if (isPermissionDomError(err)) {
            throw normalizeFsAccessError(err, 'read file', target.cleanPath)
          }
          try {
            fileHandle = await target.parent.getFileHandle(target.name)
            fileHandleCache.set(target.cleanPath, fileHandle)
            file = await fileHandle.getFile()
          } catch (retryErr) {
            if (isPermissionDomError(retryErr)) {
              throw normalizeFsAccessError(retryErr, 'read file', target.cleanPath)
            }
            throw createError('ENOENT', `no such file or directory, open '${filepath}'`)
          }
        }
        const encoding = typeof opts === 'string' ? opts : (opts as { encoding?: string } | undefined)?.encoding
        if (encoding === 'utf8' || encoding === 'utf-8') {
          return await file.text()
        }
        const buf = await file.arrayBuffer()
        return new Uint8Array(buf)
      },

      async writeFile(filepath: string, data: Uint8Array | string): Promise<void> {
        const target = await resolveTarget(filepath, true)
        if (!target) {
          throw createError('EISDIR', `illegal operation on a directory, write`)
        }
        invalidateGitObjectsDirCache(target.cleanPath)
        let writable: FileSystemWritableFileStream | undefined
        try {
          let fileHandle = fileHandleCache.get(target.cleanPath)
          if (!fileHandle) {
            try {
              fileHandle = await target.parent.getFileHandle(target.name, { create: false })
            } catch (openErr) {
              if (isPermissionDomError(openErr)) {
                throw openErr
              }
              fileHandle = await target.parent.getFileHandle(target.name, { create: true })
            }
            fileHandleCache.set(target.cleanPath, fileHandle)
            kindCache.set(target.cleanPath, 'file')
          }
          try {
            writable = await fileHandle.createWritable()
          } catch (writableErr) {
            if (!isNotFoundError(writableErr)) {
              throw writableErr
            }
            fileHandleCache.delete(target.cleanPath)
            fileHandle = await target.parent.getFileHandle(target.name, { create: true })
            fileHandleCache.set(target.cleanPath, fileHandle)
            kindCache.set(target.cleanPath, 'file')
            writable = await fileHandle.createWritable()
          }
          await writable.write(data as unknown as FileSystemWriteChunkType)
          await writable.close()
        } catch (err) {
          if (writable) {
            await writable.abort?.().catch(() => {})
          }
          throw normalizeFsAccessError(err, 'write file', target.cleanPath)
        }
      },

      async mkdir(dirpath: string): Promise<void> {
        invalidateGitObjectsDirCache(toSegments(dirpath).join('/'))
        await resolveDir(dirpath, true)
      },

      async rmdir(dirpath: string): Promise<void> {
        await removeTargetEntry(dirpath, true)
      },

      async unlink(filepath: string): Promise<void> {
        await removeTargetEntry(filepath, false)
      },

      async readdir(dirpath: string): Promise<string[]> {
        return (await readDirectoryCached(dirpath)).entries
      },

      async stat(filepath: string): Promise<{
        isFile: () => boolean
        isDirectory: () => boolean
        isSymbolicLink: () => boolean
        size: number
        mtimeMs: number
        ctimeMs: number
        dev: number
        ino: number
        uid: number
        gid: number
        type: 'file' | 'dir'
        mode: number
      }> {
        const parts = toSegments(filepath)
        if (parts.length === 0) {
          return {
            isFile: () => false,
            isDirectory: () => true,
            isSymbolicLink: () => false,
            size: 0,
            ctimeMs: 0,
            dev: 0,
            ino: 0,
            uid: 0,
            gid: 0,
            mtimeMs: Date.now(),
            type: 'dir',
            mode: 0o040755,
          }
        }
        const cleanPath = parts.join('/')
        const makeDirStat = () => ({
          isFile: () => false,
          isDirectory: () => true,
          isSymbolicLink: () => false,
          size: 0,
          ctimeMs: 0,
          dev: 0,
          ino: 0,
          uid: 0,
          gid: 0,
          mtimeMs: Date.now(),
          type: 'dir' as const,
          mode: 0o040755,
        })
        const makeFileStat = (file: File) => ({
          isFile: () => true,
          isDirectory: () => false,
          isSymbolicLink: () => false,
          size: file.size,
          ctimeMs: 0,
          dev: 0,
          ino: 0,
          uid: 0,
          gid: 0,
          mtimeMs: file.lastModified,
          type: 'file' as const,
          mode: 0o100644,
        })

        // Fast path: cached directory handle from readdir()/resolveDir()
        if (kindCache.get(cleanPath) === 'directory' && dirCache.has(cleanPath)) {
          return makeDirStat()
        }

        // Fast path: cached file handle from readdir()/readFile()
        const cachedFileHandle = fileHandleCache.get(cleanPath)
        if (cachedFileHandle) {
          try {
            return makeFileStat(await cachedFileHandle.getFile())
          } catch {
            fileHandleCache.delete(cleanPath)
            kindCache.delete(cleanPath)
          }
        }

        const target = await resolveTarget(filepath)
        if (!target) {
          throw createError('ENOENT', `no such file or directory, stat '${filepath}'`)
        }
        // Try file first
        try {
          const fileHandle = await target.parent.getFileHandle(target.name)
          fileHandleCache.set(cleanPath, fileHandle)
          kindCache.set(cleanPath, 'file')
          const file = await fileHandle.getFile()
          return makeFileStat(file)
        } catch {
          // Try directory
          try {
            const subDir = await target.parent.getDirectoryHandle(target.name)
            dirCache.set(cleanPath, subDir)
            kindCache.set(cleanPath, 'directory')
            return makeDirStat()
          } catch {
            invalidatePath(cleanPath)
            throw createError('ENOENT', `no such file or directory, stat '${filepath}'`)
          }
        }
      },

      async lstat(filepath: string) {
        return this.stat(filepath)
      },

      async readlink(): Promise<string> {
        throw createError('ENOSYS', `readlink not supported`)
      },

      async symlink(): Promise<void> {
        throw createError('ENOSYS', `symlink not supported`)
      },
    },
  }
}
