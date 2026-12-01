import { cleanupPassedTestResults } from '../scripts/e2e-cleanup.cjs'

export default function globalTeardown() {
  cleanupPassedTestResults()
}
