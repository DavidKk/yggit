'use client'

import React from 'react'

import { WorkspaceHeaderActionsSlot } from '@/components/layout/WorkspaceHeaderContext'
import { WorkdeskBoard } from '@/components/workdesk/WorkdeskBoard'
import { WorkdeskTopActions } from '@/components/workdesk/WorkdeskTopActions'

interface Props {
  params: Promise<{ taskId: string }>
}

export default function WorkdeskTaskPage({ params }: Props) {
  const { taskId } = React.use(params)

  return (
    <>
      <WorkspaceHeaderActionsSlot>
        <WorkdeskTopActions />
      </WorkspaceHeaderActionsSlot>
      <div className="flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden bg-paper select-text">
        <WorkdeskBoard initialActiveTaskId={decodeURIComponent(taskId)} />
      </div>
    </>
  )
}
