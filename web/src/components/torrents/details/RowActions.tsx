/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { MoreHorizontal, type LucideIcon } from "lucide-react"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"

export interface RowAction {
  id: string
  label: string
  icon: LucideIcon
  onSelect: () => void
  disabled?: boolean
  hint?: string
  destructive?: boolean
}

function ActionLabel({ action }: { action: RowAction }) {
  if (!action.hint) return action.label
  return (
    <span className="flex flex-col">
      <span>{action.label}</span>
      <span className="text-xs text-muted-foreground">{action.hint}</span>
    </span>
  )
}

const startsDangerZone = (actions: readonly RowAction[], index: number) => index > 0 && actions[index].destructive && !actions[index - 1].destructive

export function ContextMenuActions({ actions }: { actions: readonly RowAction[] }) {
  return actions.map((action, index) => (
    <Fragment key={action.id}>
      {startsDangerZone(actions, index) && <ContextMenuSeparator />}
      <ContextMenuItem variant={action.destructive ? "destructive" : "default"} disabled={action.disabled} onSelect={action.onSelect}>
        <action.icon />
        <ActionLabel action={action} />
      </ContextMenuItem>
    </Fragment>
  ))
}

export function DropdownMenuActions({ actions }: { actions: readonly RowAction[] }) {
  return actions.map((action, index) => (
    <Fragment key={action.id}>
      {startsDangerZone(actions, index) && <DropdownMenuSeparator />}
      <DropdownMenuItem variant={action.destructive ? "destructive" : "default"} disabled={action.disabled} onSelect={action.onSelect}>
        <action.icon />
        <ActionLabel action={action} />
      </DropdownMenuItem>
    </Fragment>
  ))
}

export function RowActionsMenu({ actions }: { actions: readonly RowAction[] }) {
  const { t } = useTranslation("torrents")
  if (actions.length === 0) return null
  const label = t("detailsPanel.actions.rowActions")
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-6" aria-label={label} onClick={event => event.stopPropagation()}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuActions actions={actions} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
