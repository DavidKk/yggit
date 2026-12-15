/** @jest-environment jsdom */

import { getLastWorkspaceUrl, saveLastWorkspaceUrl } from '@/lib/git/last-git-url'

describe('last-workspace-url navigation memory', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    window.history.replaceState({}, '', '/local/settings/workdesk')
  })

  it('returns to saved Workdesk route when entered from Workdesk, and Git route when entered from Git', () => {
    saveLastWorkspaceUrl('/local/workdesk/tasks/sync-default-branches')
    expect(getLastWorkspaceUrl('local')).toBe('/local/workdesk/tasks/sync-default-branches')

    saveLastWorkspaceUrl('/local/git/org/repo?remote=origin')
    expect(getLastWorkspaceUrl('local')).toBe('/local/git/org/repo?remote=origin')
  })

  it('prefers explicit returnTo workspace query over stored URL and ignores non-workspace returnTo', () => {
    saveLastWorkspaceUrl('/local/workdesk')
    window.history.replaceState({}, '', '/local/settings/workdesk?returnTo=%2Flocal%2Fsettings%2Fmenus')
    expect(getLastWorkspaceUrl('local')).toBe('/local/workdesk')

    window.history.replaceState({}, '', '/local/settings/workdesk?returnTo=%2Flocal%2Fworkdesk%2Ftasks%2Fclean')
    expect(getLastWorkspaceUrl('local')).toBe('/local/workdesk/tasks/clean')
  })
})
