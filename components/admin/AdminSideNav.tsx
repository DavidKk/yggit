'use client'

import React from 'react'
import { LuBot, LuBoxes, LuFolderTree, LuKeyRound, LuShield, LuSparkles, LuUsers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavGroup } from '@/components/layout/SecondarySideNav'
import { withDriverModePath } from '@/lib/git/route-mode'

export type AdminSectionKey = 'users' | 'groups' | 'models' | 'oauth' | 'skills' | 'workspaces' | 'governance'

interface Props {
  activeSection: AdminSectionKey
}

export function AdminSideNav({ activeSection }: Props) {
  const t = useT()

  const navGroups: SecondarySideNavGroup<AdminSectionKey>[] = [
    {
      id: 'admin-directory',
      items: [
        {
          id: 'users',
          label: t('gitAgent.teamAdminNavUsers') || 'Members',
          href: '/admin/users',
          icon: <LuUsers className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'groups',
          label: t('gitAgent.teamAdminNavGroups') || 'Groups',
          href: '/admin/groups',
          icon: <LuFolderTree className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
    {
      id: 'admin-platform',
      items: [
        {
          id: 'models',
          label: t('gitAgent.teamAdminNavModels') || 'Team AI Models',
          href: '/admin/models',
          icon: <LuBot className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'oauth',
          label: t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth',
          href: '/admin/oauth',
          icon: <LuKeyRound className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'skills',
          label: t('gitAgent.teamAdminNavSkills') || 'Team Skills',
          href: '/admin/skills',
          icon: <LuSparkles className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'workspaces',
          label: t('gitAgent.teamAdminNavWorkspaces') || 'Workspace Catalogs',
          href: '/admin/workspaces',
          icon: <LuBoxes className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'governance',
          label: t('gitAgent.teamAdminNavGovernance') || 'Governance & MR Rules',
          href: '/admin/governance',
          icon: <LuShield className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
  ]

  return <SecondarySideNav ariaLabel="Team Admin Navigation" groups={navGroups} activeId={activeSection} aboutHref={withDriverModePath('/settings/about', 'local')} />
}
