/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { ContextMenuItem, ContextMenuShortcut } from "@/components/ui/context-menu"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useEffectiveShortcuts } from "@/hooks/useEffectiveShortcuts"
import { COARSE_POINTER_QUERY, useMediaQuery } from "@/hooks/useMediaQuery"
import { isBulkActionOffered } from "@/lib/bulk-actions"
import { isMac } from "@/lib/keyboard"
import type { TorrentActionCommandId } from "@/lib/shortcuts/commands"
import { commandKeyHint } from "@/lib/shortcuts/label"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import type { TorrentCommand } from "./bulk-actions/useBulkActionCommands"

type CommandEntryProps<Id extends TorrentActionCommandId> = {
  id: Id
  commands: Record<Id, TorrentCommand>
  children: ReactNode
  destructive?: boolean
  hideIfNotOffered?: boolean
} & ({ type: "button"; label: string } | { type?: "context" | "dropdown" })

function useCommandKeyHint(id: TorrentActionCommandId): string | undefined {
  const { t } = useTranslation("common")
  const shortcuts = useEffectiveShortcuts()
  const coarse = useMediaQuery(COARSE_POINTER_QUERY)
  return coarse ? undefined : commandKeyHint(shortcuts, id, isMac ? "mac" : "other", t)
}

export function CommandEntry<Id extends TorrentActionCommandId>(props: CommandEntryProps<Id>) {
  const { commands, id, children, destructive } = props
  const command = commands[id]
  const keyHint = useCommandKeyHint(id)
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
        <TooltipContent>
          {props.label}
          {keyHint !== undefined && <> <kbd className="ml-1 font-sans opacity-70">{keyHint}</kbd></>}
        </TooltipContent>
      </Tooltip>
    )
  }

  const MenuItem = props.type === "dropdown" ? DropdownMenuItem : ContextMenuItem
  const MenuShortcut = props.type === "dropdown" ? DropdownMenuShortcut : ContextMenuShortcut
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
      {keyHint !== undefined && <> <MenuShortcut className="pl-4 tracking-normal">{keyHint}</MenuShortcut></>}
    </MenuItem>
  )
}
