/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useHandoff } from "@/components/kit/use-handoff"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { isBulkActionOffered, type BulkActionCanRun, type BulkActionPick } from "@/lib/bulk-actions"
import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { hasScheduledDelete, scheduledDeleteCountSuffix } from "@/lib/scheduled-delete"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getToggleSelectionState } from "@/lib/torrent-utils"
import type { Torrent } from "@/types"
import { ChevronLeft, ChevronRight, TimerOff, Trash2 } from "lucide-react"
import { useReducer, useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { BulkWarmAction } from "../bulk-actions/bulk-action-state"
import { bulkActionCommands } from "../bulk-actions/useBulkActionCommands"
import { prefetchShareSettings } from "../share-prefetch"
import type { TorrentEntries } from "../useTorrentEntryCommands"
import type { TorrentActionCommandId, TorrentEntryId } from "@/lib/shortcuts/commands"
import { MobileActionGroupList, type FlagStates } from "./MobileActionGroupList"
import { MobilePinnedActionsTray } from "./MobilePinnedActionsTray"
import { groupTitle, renderGroupIcon } from "./mobile-actions-meta"
import {
  INITIAL_MOBILE_ACTIONS_SHEET_STATE,
  MAX_PINNED_MOBILE_ACTIONS,
  MOBILE_ACTION_GROUPS,
  MOBILE_PINNED_ACTIONS_KEY,
  PINNED_MOBILE_ACTIONS_SETTING,
  isMobileFlagActionId,
  mobileActionCommand,
  mobileActionsSheetReducer,
  togglePinnedMobileAction,
  type MobileActionGroupId,
  type MobileActionId,
  type MobileFlagActionId
} from "./mobile-actions-state"

export interface MobileTorrentActionsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  actionTarget: ActionTarget
  canRunBulkAction: BulkActionCanRun
  isAllSelected: boolean
  effectiveSelectionCount: number
  selectedTorrents: Torrent[]
  stateUnknownForSelection: boolean
  entries: TorrentEntries
  onPickBulkAction: (pick: BulkActionPick) => void
  onWarmBulkAction?: (action: BulkWarmAction) => void
}

const FLAG_ACTION_IDS: readonly MobileFlagActionId[] = ["forceStart", "sequentialDownload", "autoTmm"]

export function MobileTorrentActionsSheet({
  open,
  onOpenChange,
  actionTarget,
  canRunBulkAction,
  isAllSelected,
  effectiveSelectionCount,
  selectedTorrents,
  stateUnknownForSelection,
  entries,
  onPickBulkAction,
  onWarmBulkAction,
}: MobileTorrentActionsSheetProps) {
  const { t } = useTranslation("torrents")
  const [sheetState, dispatch] = useReducer(mobileActionsSheetReducer, INITIAL_MOBILE_ACTIONS_SHEET_STATE)
  const [pinnedActions, setPinnedActions] = useClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)
  const settingsSettled = useClientSettingsSettled()
  const commands = {
    ...bulkActionCommands({
      getActionTarget: () => actionTarget,
      canRun: canRunBulkAction,
      pick: onPickBulkAction,
      warm: onWarmBulkAction,
    }),
    ...entries,
  }
  const latestCommands = useRef(commands)
  latestCommands.current = commands

  const flagStates: FlagStates = {
    forceStart: getToggleSelectionState(selectedTorrents.map((item) => item.force_start), stateUnknownForSelection),
    sequentialDownload: getToggleSelectionState(selectedTorrents.map((item) => item.seq_dl), stateUnknownForSelection),
    autoTmm: getToggleSelectionState(selectedTorrents.map((item) => item.auto_tmm), stateUnknownForSelection),
  }

  const isEntry = (id: TorrentActionCommandId): id is TorrentEntryId => id in entries
  const availabilityOf = (id: MobileActionId) => commands[mobileActionCommand(id, flagStates)].availability
  const isOffered = (id: MobileActionId) => isBulkActionOffered(availabilityOf(id))
  const isDisabled = (id: MobileActionId) => !availabilityOf(id).canRun

  const disabledReason = (id: MobileActionId): string | undefined => {
    const availability = availabilityOf(id)
    if (availability.canRun) return undefined
    if (availability.reason === "incomplete") return t("mobileCards.actionsSheet.completeOnlyHint")
    if (availability.reason === "single-only" && !isEntry(mobileActionCommand(id, flagStates))) {
      return t("mobileCards.actionsSheet.summaries.singleTorrentOnly")
    }
    return undefined
  }

  const deleteCommand = commands["torrent.delete"]
  const deleteAvailability = deleteCommand.availability
  const cancelScheduledAvailability = commands["torrent.cancel-scheduled-delete"].availability
  const scheduledCount = selectedTorrents.filter(hasScheduledDelete).length
  const isCommandDisabled = (id: TorrentActionCommandId) => !commands[id].availability.canRun

  const handleOpenChange = (nextOpen: boolean) => {
    dispatch({ type: "reset" })
    onOpenChange(nextOpen)
  }
  const handoff = useHandoff(handleOpenChange)

  const runCommand = (id: TorrentActionCommandId) => {
    const command = commands[id]
    if (!command.canRun()) return
    if (id.startsWith("torrent.copy-")) {
      handleOpenChange(false)
      command.run()
      return
    }
    handoff.handOff(() => latestCommands.current[id].run())
  }

  const handleActionIntent = (id: MobileActionId) => {
    if (id === "share") prefetchShareSettings()
  }

  const runAction = (id: MobileActionId) => {
    if (isDisabled(id)) return

    if (isMobileFlagActionId(id) && flagStates[id].mixed) {
      dispatch({ type: "toggleMixedPin", flag: id })
      return
    }
    runCommand(mobileActionCommand(id, flagStates))
  }

  const handleTogglePin = (id: MobileActionId) => {
    if (!settingsSettled) return
    const result = togglePinnedMobileAction(pinnedActions, id)
    if (result.changed === "full") {
      toast.info(t("mobileCards.actionsSheet.pinned.maxReached", { max: MAX_PINNED_MOBILE_ACTIONS }))
      return
    }
    setPinnedActions(result.next)
    if (result.next.length === 0) {
      dispatch({ type: "stopEditingPins" })
    }
  }

  const visibleGroups = MOBILE_ACTION_GROUPS
    .map((group) => ({ id: group.id, items: group.items.filter(isOffered) }))
    .filter((group) => group.items.length > 0)

  const visiblePinned = pinnedActions.filter(isOffered)
  const mixedCount = FLAG_ACTION_IDS.filter((flag) => flagStates[flag].mixed).length

  const activeFlagShortLabels: string[] = []
  if (flagStates.forceStart.allEnabled && !flagStates.forceStart.mixed) {
    activeFlagShortLabels.push(t("mobileCards.actionsSheet.flags.shortForce"))
  }
  if (flagStates.sequentialDownload.allEnabled && !flagStates.sequentialDownload.mixed) {
    activeFlagShortLabels.push(t("mobileCards.actionsSheet.flags.shortSeq"))
  }
  if (flagStates.autoTmm.allEnabled && !flagStates.autoTmm.mixed) {
    activeFlagShortLabels.push(t("mobileCards.actionsSheet.flags.shortTmm"))
  }

  const renderGroupSummary = (groupId: MobileActionGroupId, itemCount: number) => {
    switch (groupId) {
      case "control":
        if (mixedCount > 0) {
          return (
            <Badge variant="warning" size="sm">
              {t("mobileCards.actionsSheet.summaries.flagsMixed", { count: mixedCount })}
            </Badge>
          )
        }
        if (activeFlagShortLabels.length > 0) {
          return (
            <Badge variant="default" size="sm">
              {t("mobileCards.actionsSheet.summaries.flagsOn", { flags: activeFlagShortLabels.join(" · ") })}
            </Badge>
          )
        }
        return (
          <Badge variant="secondary" size="sm">
            {t("mobileCards.actionsSheet.summaries.flagsAllOff")}
          </Badge>
        )
      case "queue":
        return <span className="text-xs text-muted-foreground">{t("mobileCards.actionsSheet.summaries.queue")}</span>
      case "crossseed":
        return (
          <span className="text-xs text-muted-foreground">
            {effectiveSelectionCount !== 1
              ? t("mobileCards.actionsSheet.summaries.singleTorrentOnly")
              : t("mobileCards.actionsSheet.summaries.toolsCount", { count: itemCount })}
          </span>
        )
      case "limits":
        return <span className="text-xs text-muted-foreground">{t("mobileCards.actionsSheet.summaries.limits")}</span>
      case "transfer":
      case "edit":
        return (
          <span className="text-xs text-muted-foreground">
            {t("mobileCards.actionsSheet.summaries.actionsCount", { count: itemCount })}
          </span>
        )
    }
  }

  const activeGroup =
    sheetState.view === "group"
      ? visibleGroups.find((group) => group.id === sheetState.group) ?? null
      : null

  const activeMixedFlag =
    sheetState.view === "root" &&
    sheetState.activeMixedPin !== null &&
    flagStates[sheetState.activeMixedPin].mixed &&
    visiblePinned.includes(sheetState.activeMixedPin)
      ? sheetState.activeMixedPin
      : null

  const editingPins = sheetState.view === "root" && sheetState.editingPins

  return (
    <ResponsiveDialog
      kind="quick"
      size="sm"
      closeButton
      open={open}
      onOpenChange={handleOpenChange}
      onCloseAutoFocus={handoff.onCloseAutoFocus}
      title={activeGroup
        ? groupTitle(activeGroup.id, t)
        : isAllSelected
          ? t("mobileCards.actionsForAll", { count: effectiveSelectionCount })
          : t("mobileCards.actionsForCount", { count: effectiveSelectionCount })}
      headerStart={activeGroup && (
        <Button
          type="button"
          variant="secondary"
          size="xs"
          onClick={() => dispatch({ type: "back" })}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t("mobileCards.actionsSheet.back")}
        </Button>
      )}
    >
      {activeGroup ? (
        <MobileActionGroupList
          groupId={activeGroup.id}
          items={activeGroup.items}
          effectiveSelectionCount={effectiveSelectionCount}
          flagStates={flagStates}
          pinnedActions={pinnedActions}
          settingsSettled={settingsSettled}
          isDisabled={isDisabled}
          isCommandDisabled={isCommandDisabled}
          disabledReason={(id) => disabledReason(id)}
          onRunAction={runAction}
          onActionIntent={handleActionIntent}
          onRunCommand={runCommand}
          onTogglePin={handleTogglePin}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="divide-y divide-border overflow-hidden rounded-lg border bg-secondary/40">
            {visibleGroups.map((group) => (
              <button
                key={group.id}
                type="button"
                onClick={() => dispatch({ type: "openGroup", group: group.id })}
                onPointerEnter={group.items.includes("share") ? prefetchShareSettings : undefined}
                onFocus={group.items.includes("share") ? prefetchShareSettings : undefined}
                className="flex w-full items-center justify-between gap-2 px-3 py-3 text-left transition-colors hover:bg-muted cursor-pointer"
              >
                <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium">
                  {renderGroupIcon(group.id)}
                  <span className="truncate">{groupTitle(group.id, t)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {renderGroupSummary(group.id, group.items.length)}
                  <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </span>
              </button>
            ))}
          </div>

          <MobilePinnedActionsTray
            pinnedActions={pinnedActions}
            isOffered={isOffered}
            effectiveSelectionCount={effectiveSelectionCount}
            flagStates={flagStates}
            editingPins={editingPins}
            activeMixedFlag={activeMixedFlag}
            settingsSettled={settingsSettled}
            isDisabled={isDisabled}
            isCommandDisabled={isCommandDisabled}
            onToggleEditPins={() => dispatch({ type: "toggleEditPins" })}
            onTogglePin={handleTogglePin}
            onRunAction={runAction}
            onActionIntent={handleActionIntent}
            onRunCommand={runCommand}
          />

          {((isBulkActionOffered(cancelScheduledAvailability) && scheduledCount > 0) || isBulkActionOffered(deleteAvailability)) && (
            <div className="mt-0.5 flex flex-col gap-2 border-t pt-3">
              {isBulkActionOffered(cancelScheduledAvailability) && scheduledCount > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!cancelScheduledAvailability.canRun}
                  onClick={() => runCommand("torrent.cancel-scheduled-delete")}
                  className="w-full"
                >
                  <TimerOff className="size-4" aria-hidden="true" />
                  {t("scheduledDelete.cancel")}{scheduledDeleteCountSuffix(scheduledCount, effectiveSelectionCount, stateUnknownForSelection)}
                </Button>
              )}

              {isBulkActionOffered(deleteAvailability) && (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={!deleteAvailability.canRun}
                  onClick={() => runCommand("torrent.delete")}
                  onPointerDown={deleteCommand.warm?.run}
                  onFocus={deleteCommand.warm?.run}
                  className="w-full"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {t("managementBar.delete")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </ResponsiveDialog>
  )
}
