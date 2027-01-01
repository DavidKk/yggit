const RUNTIME_PATH_RE = /(^|\/)(data|logs|coverage|out|build|dist|tmp|\.next|\.jest-yggit-root|\.cursor|\.husky)(\/|$)/
const GENERATED_FILE_RE = /(^|\/)next-env\.d\.ts$/

function isSourcePath(file) {
  const normalized = file.replace(/\\/g, '/')
  if (GENERATED_FILE_RE.test(normalized)) return false
  return !RUNTIME_PATH_RE.test(normalized)
}

function isEslintPath(file) {
  const normalized = file.replace(/\\/g, '/')
  return isSourcePath(normalized)
}

module.exports = {
  '**/*.{js,jsx,cjs,ts,tsx,md,yml,yaml,json,css,mjs}': (files) => {
    const filtered = files.filter(isSourcePath)
    if (filtered.length === 0) return []
    return `prettier --config .prettierrc.cjs --write ${filtered.map((file) => JSON.stringify(file)).join(' ')}`
  },
  '**/*.{ts,tsx,mjs}': (files) => {
    const filtered = files.filter(isEslintPath)
    if (filtered.length === 0) return []
    const cmds = [`eslint --config eslint.config.mjs --no-warn-ignored ${filtered.map((file) => JSON.stringify(file)).join(' ')}`]
    const agentFiles = filtered.filter((file) => /(^|\/)(lib|services)\/agent\//.test(file.replace(/\\/g, '/')))
    if (agentFiles.length > 0) {
      cmds.push(`node scripts/check-no-keyword-intent.mjs ${agentFiles.map((file) => JSON.stringify(file)).join(' ')}`)
    }
    const uiFiles = filtered.filter((file) => /(^|\/)(app|components)\/.*\.tsx$/.test(file.replace(/\\/g, '/')))
    if (uiFiles.length > 0) {
      cmds.push(`node scripts/check-native-controls.mjs ${uiFiles.map((file) => JSON.stringify(file)).join(' ')}`)
    }
    return cmds
  },
}
