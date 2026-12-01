const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')

/** Remove transient Playwright MCP and test result directories when requested. */
function removeE2eArtifacts({ includeTestResults }) {
  fs.rmSync(path.join(ROOT, '.playwright-mcp'), { recursive: true, force: true })
  if (includeTestResults) {
    fs.rmSync(path.join(ROOT, 'test-results'), { recursive: true, force: true })
  }
}

/** Keep `test-results` only when the run recorded actual failures; otherwise remove it. */
function cleanupPassedTestResults() {
  const resultsDir = path.join(ROOT, 'test-results')
  const lastRunFile = path.join(resultsDir, '.last-run.json')
  let hasFailures = false
  if (fs.existsSync(lastRunFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(lastRunFile, 'utf8'))
      hasFailures = parsed.status === 'failed' || (Array.isArray(parsed.failedTests) && parsed.failedTests.length > 0)
    } catch {
      hasFailures = false
    }
  }
  removeE2eArtifacts({ includeTestResults: !hasFailures })
}

module.exports = { removeE2eArtifacts, cleanupPassedTestResults }
