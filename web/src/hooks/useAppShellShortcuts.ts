/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { NAV_ITEM_DEFINITIONS, type NavItemData } from "@/config/navigation"
import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { instancesKey } from "@/hooks/useInstances"
import { useCommandOwner } from "@/hooks/useCommandOwner"
import { useShortcutListener } from "@/hooks/useShortcutListener"
import { readCachedInstances } from "@/lib/boot-cache"
import { isDemo } from "@/lib/demo"
import { navigateWithSearch } from "@/lib/router-search"
import type { NavCommandId } from "@/lib/shortcuts/commands"
import type { CommandHandler, OwnerHandlers } from "@/lib/shortcuts/listener"
import type { InstanceResponse } from "@/types"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

function hasAllNavCommands(
  handlers: Partial<Record<NavCommandId, CommandHandler>>
): handlers is Record<NavCommandId, CommandHandler> {
  return NAV_ITEM_DEFINITIONS.every((item) => handlers[`nav.${item.id}`] !== undefined)
}

function buildNavHandlers(
  createHandler: (item: NavItemData) => CommandHandler
): Readonly<Record<NavCommandId, CommandHandler>> {
  const entries: Partial<Record<NavCommandId, CommandHandler>> = {}
  for (const item of NAV_ITEM_DEFINITIONS) {
    entries[`nav.${item.id}`] = createHandler(item)
  }
  if (!hasAllNavCommands(entries)) {
    throw new Error("Navigation command list is incomplete")
  }
  return entries
}

export function useAppShellShortcuts(): void {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { state: layoutRoute } = useLayoutRoute()

  const activeInstances = (): InstanceResponse[] => {
    const cached = queryClient.getQueryData<InstanceResponse[]>(instancesKey) ?? readCachedInstances()
    return (cached ?? []).filter((instance) => instance.isActive)
  }

  const instanceSlotHandler = (slotIndex: number): CommandHandler => ({
    canRun: () => activeInstances()[slotIndex] !== undefined,
    run: () => {
      const target = activeInstances()[slotIndex]
      if (!target) return
      void navigate({ to: "/instances/$instanceId", params: { instanceId: String(target.id) } })
    },
  })

  const navHandlers = buildNavHandlers((item) => ({
    canRun: () => !isDemo,
    run: () => {
      navigateWithSearch({
        navigate,
        to: item.href,
        search: item.search ? { ...item.search } : {},
      })
    },
  }))

  const handlers: OwnerHandlers<"app-shell"> = {
    ...navHandlers,
    "instance.1": instanceSlotHandler(0),
    "instance.2": instanceSlotHandler(1),
    "instance.3": instanceSlotHandler(2),
    "instance.4": instanceSlotHandler(3),
    "instance.5": instanceSlotHandler(4),
    "instance.6": instanceSlotHandler(5),
    "instance.7": instanceSlotHandler(6),
    "instance.8": instanceSlotHandler(7),
    "instance.9": instanceSlotHandler(8),
    "instance.unified": {
      canRun: () => activeInstances().length > 1,
      run: () => {
        void navigate({ to: "/instances" })
      },
    },
  }

  useCommandOwner("app-shell", handlers)
  useShortcutListener(layoutRoute.showInstanceControls)
}
