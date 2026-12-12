/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { ContextMenuItem } from "@/components/ui/context-menu"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { isBulkActionOffered } from "@/lib/bulk-actions"
import type { TorrentActionCommandId } from "@/lib/shortcuts/commands"
import type { ReactNode } from "react"
import type { TorrentCommand } from "./bulk-actions/useBulkActionCommands"

type CommandEntryProps<Id extends TorrentActionCommandId> = {
  id: Id
  commands: Record<Id, TorrentCommand>
  children: ReactNode
  destructive?: boolean
  hideIfNotOffered?: boolean
} & ({ type: "button"; label: string } | { type?: "context" | "dropdown" })

export function CommandEntry<Id extends TorrentActionCommandId>(props: CommandEntryProps<Id>) {
  const { commands, id, children, destructive } = props
  const command = commands[id]
  const { availability, warm } = command
  if (props.hideIfNotOffered && !isBulkActionOffered(availability)) return null

  const run = () => {
    if (command.canRun()) command.run()
  }

  if (props.type === "button") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            onClick={run}
            onPointerEnter={warm?.run}
            onPointerDown={warm?.run}
            onFocus={warm?.run}
            disabled={!availability.canRun}
            aria-label={props.label}
            className={destructive ? "text-destructive hover:text-destructive" : undefined}
          >
            {children}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{props.label}</TooltipContent>
      </Tooltip>
    )
  }

  const MenuItem = props.type === "dropdown" ? DropdownMenuItem : ContextMenuItem
  return (
    <MenuItem
      onClick={run}
      onFocus={warm?.run}
      onPointerDown={warm?.pointer === "down" ? warm.run : undefined}
      onPointerEnter={warm?.pointer === "enter" ? warm.run : undefined}
      disabled={!availability.canRun}
      className={destructive ? "text-destructive" : undefined}
    >
      {children}
    </MenuItem>
  )
}
