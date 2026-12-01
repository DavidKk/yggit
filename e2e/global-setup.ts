import { removeE2eArtifacts } from '../scripts/e2e-cleanup.cjs'

export default function globalSetup() {
  removeE2eArtifacts({ includeTestResults: true })
}
