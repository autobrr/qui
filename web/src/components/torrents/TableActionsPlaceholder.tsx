/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { usePersistedGroupCopies } from "@/hooks/usePersistedGroupCopies"
import { usePersistedStretchMode } from "@/hooks/usePersistedStretchMode"
import { isDemo } from "@/lib/demo"
import { cn } from "@/lib/utils"
import { Columns3, Maximize2, Minimize2 } from "lucide-react"
import { GroupCopiesButton } from "./table/GroupCopiesToolbar"

export function TableActionsPlaceholder({ instanceId, className }: { instanceId: number; className: string }) {
  const [groupCopies] = usePersistedGroupCopies()
  const [stretch] = usePersistedStretchMode(instanceId)
  const { viewMode } = usePersistedCompactViewState("desktop")
  return (
    <span aria-hidden="true" inert className={cn("items-center gap-1", className)}>
      {!isDemo && <GroupCopiesButton groupCopies={groupCopies} />}
      {viewMode !== "compact" && (
        <>
          <span className={cn("contents", stretch && "text-muted-foreground")}>
            <Button variant="outline" size="icon">{stretch ? <Minimize2 /> : <Maximize2 />}</Button>
          </span>
          <Button variant="outline" size="icon"><Columns3 /></Button>
        </>
      )}
    </span>
  )
}
