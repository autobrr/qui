/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import { memo, type ReactNode } from "react"
import { ContextMenuActions, type RowAction } from "./RowActions"

export const TrackerContextMenu = memo(function TrackerContextMenu({
  children,
  actions,
}: {
  children: ReactNode
  actions: readonly RowAction[]
}) {
  if (actions.length === 0) {
    return <>{children}</>
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuActions actions={actions} />
      </ContextMenuContent>
    </ContextMenu>
  )
})
