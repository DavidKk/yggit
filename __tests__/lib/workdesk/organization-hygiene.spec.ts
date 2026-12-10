import type { GitProjectView } from '@/lib/git/types'
import { BLOATED_GROUP_THRESHOLD, detectOrganizationHygiene, pruneOrganizedGroupProjects } from '@/lib/workdesk/detectors/organization-hygiene'

describe('OrganizationHygieneDetector', () => {
  it('returns no findings when total projects in a group is less than the bloated threshold', () => {
    const projects: GitProjectView[] = [
      {
        id: '1',
        name: 'proj1',
        group: '个人项目',
        host: 'local',
        localPath: '/Users/dev/sl/proj1',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      },
      {
        id: '2',
        name: 'proj2',
        group: '个人项目',
        host: 'local',
        localPath: '/Users/dev/backend/proj2',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      },
    ]

    const findings = detectOrganizationHygiene({ projects })
    expect(findings).toHaveLength(0)
  })

  it('detects bloated group with diverse path roots and produces organization finding', () => {
    const projects: GitProjectView[] = []

    // Create 12 projects: 6 in backend, 6 in frontend
    for (let i = 0; i < BLOATED_GROUP_THRESHOLD + 2; i++) {
      const parentDir = i % 2 === 0 ? 'backend' : 'frontend'
      projects.push({
        id: `id_${i}`,
        name: `project_${i}`,
        group: '个人项目',
        host: 'local',
        localPath: `/Users/davidjones/Develop/${parentDir}/project_${i}`,
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      })
    }

    const findings = detectOrganizationHygiene({ projects })
    expect(findings).toHaveLength(1)

    const finding = findings[0]
    expect(finding.evidence?.ruleId).toBe('project-organization-hygiene')
    expect(finding.kind).toBe('custom')
    expect(finding.severity).toBe('info')
    expect(finding.lifecycle).toBe('open')
    expect(finding.evidence?.details?.projectCount).toBe(BLOATED_GROUP_THRESHOLD + 2)
    expect(finding.evidence?.details?.distinctRoots).toEqual(expect.arrayContaining(['backend', 'frontend']))
  })

  it('does not produce finding if all projects share the exact same root namespace', () => {
    const projects: GitProjectView[] = []
    for (let i = 0; i < 15; i++) {
      projects.push({
        id: `id_${i}`,
        name: `project_${i}`,
        group: '个人项目',
        host: 'local',
        localPath: `/Users/davidjones/Develop/sl/project_${i}`,
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      })
    }

    const findings = detectOrganizationHygiene({ projects })
    expect(findings).toHaveLength(0)
  })

  it('skips settled projects in organized groups until enough new unorganized repos accumulate', () => {
    const settledProjects: GitProjectView[] = []
    for (let i = 0; i < 15; i++) {
      const parentDir = i % 2 === 0 ? 'sl' : 'cod'
      settledProjects.push({
        id: `settled_${i}`,
        name: `settled_${i}`,
        group: '插件与扩展组件',
        host: 'local',
        localPath: `/Users/dev/${parentDir}/settled_${i}`,
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      })
    }

    const organizedGroupProjects = {
      插件与扩展组件: settledProjects.map((p) => p.id),
    }

    expect(detectOrganizationHygiene({ projects: settledProjects, organizedGroupProjects })).toHaveLength(0)

    const withFewNew = [
      ...settledProjects,
      {
        id: 'new_1',
        name: 'new_1',
        group: '插件与扩展组件',
        host: 'local' as const,
        localPath: '/Users/dev/snippets/new_1',
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      },
    ]
    expect(detectOrganizationHygiene({ projects: withFewNew, organizedGroupProjects })).toHaveLength(0)

    const withManyNew: GitProjectView[] = [...settledProjects]
    for (let i = 0; i < BLOATED_GROUP_THRESHOLD; i++) {
      const parentDir = i % 2 === 0 ? 'apps' : 'snippets'
      withManyNew.push({
        id: `unsettled_${i}`,
        name: `unsettled_${i}`,
        group: '插件与扩展组件',
        host: 'local',
        localPath: `/Users/dev/${parentDir}/unsettled_${i}`,
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      })
    }
    const newFindings = detectOrganizationHygiene({ projects: withManyNew, organizedGroupProjects })
    expect(newFindings).toHaveLength(1)
    expect(newFindings[0].evidence?.details?.projectCount).toBe(BLOATED_GROUP_THRESHOLD)

    const pruned = pruneOrganizedGroupProjects({ 插件与扩展组件: ['settled_0', 'moved_away'], empty_group: ['ghost'] }, settledProjects)
    expect(pruned).toEqual({ 插件与扩展组件: ['settled_0'] })
  })
})
