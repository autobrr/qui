/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { TorrentActionCommandId } from "@/lib/shortcuts/commands"
import { cn } from "@/lib/utils"
import { Pin, X } from "lucide-react"
import { useId } from "react"
import { useTranslation } from "react-i18next"
import type { FlagStates } from "./MobileActionGroupList"
import { actionLabel, actionShortLabel, flagShortLabel, renderActionIcon } from "./mobile-actions-meta"
import {
  MAX_PINNED_MOBILE_ACTIONS,
  MOBILE_ACTION_COMMANDS,
  isMobileFlagActionId,
  type MobileActionId,
  type MobileFlagActionId
} from "./mobile-actions-state"

const PINNED_GRID_COLS: Record<1 | 2 | 3, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
}

interface MobilePinnedActionsTrayProps {
  pinnedActions: readonly MobileActionId[]
  isOffered: (id: MobileActionId) => boolean
  effectiveSelectionCount: number
  flagStates: FlagStates
  editingPins: boolean
  activeMixedFlag: MobileFlagActionId | null
  settingsSettled: boolean
  isDisabled: (id: MobileActionId) => boolean
  isCommandDisabled: (id: TorrentActionCommandId) => boolean
  onToggleEditPins: () => void
  onTogglePin: (id: MobileActionId) => void
  onRunAction: (id: MobileActionId) => void
  onActionIntent: (id: MobileActionId) => void
  onRunCommand: (id: TorrentActionCommandId) => void
}

export function MobilePinnedActionsTray({
  pinnedActions,
  isOffered,
  effectiveSelectionCount,
  flagStates,
  editingPins,
  activeMixedFlag,
  settingsSettled,
  isDisabled,
  isCommandDisabled,
  onToggleEditPins,
  onTogglePin,
  onRunAction,
  onActionIntent,
  onRunCommand,
}: MobilePinnedActionsTrayProps) {
  const { t } = useTranslation("torrents")
  const idPrefix = useId()

  if (pinnedActions.length === 0) return null

  const displayedPinned = editingPins ? pinnedActions : pinnedActions.filter(isOffered)
  const pinnedColsClass =
    displayedPinned.length === 1
      ? PINNED_GRID_COLS[1]
      : displayedPinned.length === 2
        ? PINNED_GRID_COLS[2]
        : PINNED_GRID_COLS[3]

  const mixedPromptId = `${idPrefix}-mixed-prompt`
  const enableAllId = `${idPrefix}-mixed-enable`
  const disableAllId = `${idPrefix}-mixed-disable`

  return (
    <div className="flex flex-col gap-2 pt-0.5">
      <div className="flex items-center justify-between px-0.5">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Pin className="h-3 w-3" aria-hidden="true" />
          {t("mobileCards.actionsSheet.pinned.title", {
            count: pinnedActions.length,
            max: MAX_PINNED_MOBILE_ACTIONS,
          })}
        </span>
        <button
          type="button"
          disabled={!settingsSettled}
          onClick={onToggleEditPins}
          className={cn(
            "text-xs font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50",
            editingPins ? "text-primary" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {editingPins
            ? t("mobileCards.actionsSheet.pinned.done")
            : t("mobileCards.actionsSheet.pinned.edit")}
        </button>
      </div>

      {displayedPinned.length > 0 && (
        <div className={cn("grid gap-2", pinnedColsClass)}>
          {displayedPinned.map((id) => {
            const offered = isOffered(id)
            const disabled = !editingPins && isDisabled(id)
            const flagState = isMobileFlagActionId(id) ? flagStates[id] : null
            const fullLabel = actionLabel(id, effectiveSelectionCount, t)

            return (
              <button
                key={id}
                type="button"
                disabled={disabled}
                aria-label={
                  editingPins
                    ? t("mobileCards.actionsSheet.pinned.unpinAction", { action: fullLabel })
                    : fullLabel
                }
                onClick={() => (editingPins ? onTogglePin(id) : onRunAction(id))}
                onPointerEnter={() => onActionIntent(id)}
                onFocus={() => onActionIntent(id)}
                className={cn(
                  "relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-xs font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45",
                  !offered
                    ? "border-dashed border-border bg-secondary/20 text-muted-foreground hover:bg-muted"
                    : flagState?.mixed
                      ? "border-warning/40 bg-warning/10 hover:bg-warning/15"
                      : flagState?.allEnabled
                        ? "border-primary/40 bg-primary/10 hover:bg-primary/15"
                        : "border-border bg-secondary/40 hover:bg-muted"
                )}
              >
                {editingPins ? (
                  <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full border border-border bg-card text-foreground">
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </span>
                ) : flagState ? (
                  <Badge
                    variant={flagState.mixed ? "warning" : flagState.allEnabled ? "default" : "secondary"}
                    size="sm"
                    className="absolute top-1 right-1"
                  >
                    {flagState.mixed
                      ? t("mobileCards.actionsSheet.flags.mixedShort")
                      : flagState.allEnabled
                        ? t("mobileCards.actionsSheet.flags.on")
                        : t("mobileCards.actionsSheet.flags.off")}
                  </Badge>
                ) : null}
                {renderActionIcon(id, "h-4 w-4 shrink-0")}
                <span className="max-w-full truncate">{actionShortLabel(id, effectiveSelectionCount, t)}</span>
              </button>
            )
          })}
        </div>
      )}

      {activeMixedFlag && (
        <div
          role="group"
          aria-labelledby={mixedPromptId}
          className="flex items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs"
        >
          <span id={mixedPromptId} className="truncate font-medium">
            {t("mobileCards.actionsSheet.flags.flagMixedPrompt", {
              label: flagShortLabel(activeMixedFlag, t),
            })}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              id={enableAllId}
              type="button"
              variant="outline"
              size="xs"
              disabled={isCommandDisabled(MOBILE_ACTION_COMMANDS[activeMixedFlag].on)}
              aria-labelledby={`${mixedPromptId} ${enableAllId}`}
              onClick={() => onRunCommand(MOBILE_ACTION_COMMANDS[activeMixedFlag].on)}
            >
              {activeMixedFlag === "autoTmm" ? t("mobileCards.actionsSheet.flags.enableAllDialog") : t("mobileCards.actionsSheet.flags.enableAll")}
            </Button>
            <Button
              id={disableAllId}
              type="button"
              variant="outline"
              size="xs"
              disabled={isCommandDisabled(MOBILE_ACTION_COMMANDS[activeMixedFlag].off)}
              aria-labelledby={`${mixedPromptId} ${disableAllId}`}
              onClick={() => onRunCommand(MOBILE_ACTION_COMMANDS[activeMixedFlag].off)}
            >
              {activeMixedFlag === "autoTmm" ? t("mobileCards.actionsSheet.flags.disableAllDialog") : t("mobileCards.actionsSheet.flags.disableAll")}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
