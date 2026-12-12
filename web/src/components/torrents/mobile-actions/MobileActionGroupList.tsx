/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { TorrentActionCommandId } from "@/lib/shortcuts/commands"
import { cn } from "@/lib/utils"
import { Pin } from "lucide-react"
import { useId } from "react"
import { useTranslation } from "react-i18next"
import { actionLabel, renderActionIcon } from "./mobile-actions-meta"
import {
  MAX_PINNED_MOBILE_ACTIONS,
  MOBILE_ACTION_COMMANDS,
  isMobileFlagActionId,
  type MobileActionGroupId,
  type MobileActionId,
  type MobileFlagActionId
} from "./mobile-actions-state"

export interface FlagState {
  allEnabled: boolean
  mixed: boolean
}

export type FlagStates = Record<MobileFlagActionId, FlagState>

interface MobileActionGroupListProps {
  groupId: MobileActionGroupId
  items: readonly MobileActionId[]
  effectiveSelectionCount: number
  flagStates: FlagStates
  pinnedActions: readonly MobileActionId[]
  settingsSettled: boolean
  isDisabled: (id: MobileActionId) => boolean
  isCommandDisabled: (id: TorrentActionCommandId) => boolean
  disabledReason?: (id: MobileActionId) => string | undefined
  onRunAction: (id: MobileActionId) => void
  onActionIntent: (id: MobileActionId) => void
  onRunCommand: (id: TorrentActionCommandId) => void
  onTogglePin: (id: MobileActionId) => void
}

function PinToggleButton({
  pinned,
  disabled,
  ariaLabel,
  onClick,
}: {
  pinned: boolean
  disabled: boolean
  ariaLabel: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={pinned}
      onClick={onClick}
      className={cn(
        "flex w-11 shrink-0 items-center justify-center border-l border-border transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50",
        pinned
          ? "bg-primary/10 text-primary hover:bg-primary/15"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <Pin className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

export function MobileActionGroupList({
  groupId,
  items,
  effectiveSelectionCount,
  flagStates,
  pinnedActions,
  settingsSettled,
  isDisabled,
  isCommandDisabled,
  disabledReason,
  onRunAction,
  onActionIntent,
  onRunCommand,
  onTogglePin,
}: MobileActionGroupListProps) {
  const { t } = useTranslation("torrents")
  const idPrefix = useId()

  return (
    <div className="flex flex-col gap-3">
      <div className="divide-y divide-border overflow-hidden rounded-lg border bg-secondary/40">
        {items.map((id) => {
          const label = actionLabel(id, effectiveSelectionCount, t)
          const disabled = isDisabled(id)
          const pinned = pinnedActions.includes(id)
          const pinAria = pinned
            ? t("mobileCards.actionsSheet.pinned.unpinAction", { action: label })
            : t("mobileCards.actionsSheet.pinned.pinAction", { action: label })

          if (isMobileFlagActionId(id)) {
            const state = flagStates[id]
            const labelId = `${idPrefix}-${id}-label`
            const onId = `${idPrefix}-${id}-on`
            const offId = `${idPrefix}-${id}-off`
            return (
              <div key={id} className="flex items-stretch">
                {state.mixed ? (
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2.5">
                    <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium">
                      {renderActionIcon(id, "h-4 w-4 shrink-0 text-muted-foreground")}
                      <span id={labelId} className="truncate">{label}</span>
                    </span>
                    <div role="group" aria-labelledby={labelId} className="flex shrink-0 items-center gap-1.5">
                      <Button
                        id={onId}
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={isCommandDisabled(MOBILE_ACTION_COMMANDS[id].on)}
                        aria-labelledby={`${labelId} ${onId}`}
                        onClick={() => onRunCommand(MOBILE_ACTION_COMMANDS[id].on)}
                      >
                        {t("mobileCards.actionsSheet.flags.on")}
                      </Button>
                      <Button
                        id={offId}
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={isCommandDisabled(MOBILE_ACTION_COMMANDS[id].off)}
                        aria-labelledby={`${labelId} ${offId}`}
                        onClick={() => onRunCommand(MOBILE_ACTION_COMMANDS[id].off)}
                      >
                        {t("mobileCards.actionsSheet.flags.off")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRunAction(id)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-3 text-left text-sm font-medium transition-colors hover:bg-muted cursor-pointer disabled:pointer-events-none disabled:opacity-45"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      {renderActionIcon(id, "h-4 w-4 shrink-0 text-muted-foreground")}
                      <span className="truncate">{label}</span>
                    </span>
                    <Badge variant={state.allEnabled ? "default" : "secondary"} size="sm">
                      {state.allEnabled
                        ? t("mobileCards.actionsSheet.flags.on")
                        : t("mobileCards.actionsSheet.flags.off")}
                    </Badge>
                  </button>
                )}
                <PinToggleButton
                  pinned={pinned}
                  disabled={!settingsSettled}
                  ariaLabel={pinAria}
                  onClick={() => onTogglePin(id)}
                />
              </div>
            )
          }

          return (
            <div key={id} className="flex items-stretch">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onRunAction(id)}
                onPointerEnter={() => onActionIntent(id)}
                onFocus={() => onActionIntent(id)}
                className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-3 text-left text-sm font-medium transition-colors hover:bg-muted cursor-pointer disabled:pointer-events-none disabled:opacity-45"
              >
                {renderActionIcon(id, "h-4 w-4 shrink-0 text-muted-foreground")}
                <span className="min-w-0">
                  <span className="block truncate">{label}</span>
                  {disabled && disabledReason?.(id) && (
                    <span className="block text-xs font-normal text-muted-foreground">{disabledReason(id)}</span>
                  )}
                </span>
              </button>
              <PinToggleButton
                pinned={pinned}
                disabled={!settingsSettled}
                ariaLabel={pinAria}
                onClick={() => onTogglePin(id)}
              />
            </div>
          )
        })}
      </div>

      <p className="px-0.5 text-xs text-muted-foreground">
        {groupId === "crossseed" && effectiveSelectionCount !== 1
          ? t("mobileCards.actionsSheet.pinned.singleOnlyHint")
          : t("mobileCards.actionsSheet.pinned.hint", { max: MAX_PINNED_MOBILE_ACTIONS })}
      </p>
    </div>
  )
}
