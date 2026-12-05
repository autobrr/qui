/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { BottomSheet } from "@/components/kit/ResponsiveDialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { getToggleSelectionState } from "@/lib/torrent-utils"
import { formatCount } from "@/lib/utils"
import type { Torrent } from "@/types"
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react"
import { useReducer } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { BulkActionPick } from "../bulk-actions/bulk-action-state"
import { prefetchShareSettings } from "../share-prefetch"
import { useTorrentCopyActions, type FetchTorrentField } from "../useTorrentCopyActions"
import { MobileActionGroupList, type FlagStates } from "./MobileActionGroupList"
import { MobilePinnedActionsTray } from "./MobilePinnedActionsTray"
import { flagBulkAction, groupTitle, renderGroupIcon } from "./mobile-actions-meta"
import {
  INITIAL_MOBILE_ACTIONS_SHEET_STATE,
  MAX_PINNED_MOBILE_ACTIONS,
  MOBILE_ACTION_GROUPS,
  MOBILE_PINNED_ACTIONS_KEY,
  PINNED_MOBILE_ACTIONS_SETTING,
  isMobileFlagActionId,
  mobileActionsSheetReducer,
  togglePinnedMobileAction,
  type MobileActionGroupId,
  type MobileActionId,
  type MobileFlagActionId
} from "./mobile-actions-state"

export interface MobileTorrentActionsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  isAllSelected: boolean
  effectiveSelectionCount: number
  selectedTorrents: Torrent[]
  singleSelectedTorrent: Torrent | null
  stateUnknownForSelection: boolean
  offer: { transfer: boolean; share: boolean }
  canFilterCrossSeeds: boolean
  isFilteringCrossSeeds: boolean
  onFilterCrossSeeds: () => void
  canCrossSeedSearch: boolean
  isCrossSeedSearching: boolean
  onCrossSeedSearch?: (torrent: Torrent) => void
  onManualCrossSeed?: (torrent: Torrent) => void
  supportsTorrentExport: boolean
  supportsRenameTorrent: boolean
  supportsSetComment: boolean
  isExporting: boolean
  onPickBulkAction: (pick: BulkActionPick) => void
  onDeleteIntent?: () => void
  instanceId: number
  onFetchTorrentField?: FetchTorrentField
}

const FLAG_ACTION_IDS: readonly MobileFlagActionId[] = ["forceStart", "sequentialDownload", "autoTmm"]

export function MobileTorrentActionsSheet({
  open,
  onOpenChange,
  isAllSelected,
  effectiveSelectionCount,
  selectedTorrents,
  singleSelectedTorrent,
  stateUnknownForSelection,
  offer,
  canFilterCrossSeeds,
  isFilteringCrossSeeds,
  onFilterCrossSeeds,
  canCrossSeedSearch,
  isCrossSeedSearching,
  onCrossSeedSearch,
  onManualCrossSeed,
  supportsTorrentExport,
  supportsRenameTorrent,
  supportsSetComment,
  isExporting,
  onPickBulkAction,
  onDeleteIntent,
  instanceId,
  onFetchTorrentField,
}: MobileTorrentActionsSheetProps) {
  const { t } = useTranslation("torrents")
  const [sheetState, dispatch] = useReducer(mobileActionsSheetReducer, INITIAL_MOBILE_ACTIONS_SHEET_STATE)
  const [pinnedActions, setPinnedActions] = useClientSetting(MOBILE_PINNED_ACTIONS_KEY, PINNED_MOBILE_ACTIONS_SETTING)
  const settingsSettled = useClientSettingsSettled()
  const copy = useTorrentCopyActions({
    instanceId,
    torrents: selectedTorrents,
    isAllSelected,
    count: effectiveSelectionCount,
    onFetchTorrentField,
  })

  const flagStates: FlagStates = {
    forceStart: getToggleSelectionState(selectedTorrents.map((item) => item.force_start), stateUnknownForSelection),
    sequentialDownload: getToggleSelectionState(selectedTorrents.map((item) => item.seq_dl), stateUnknownForSelection),
    autoTmm: getToggleSelectionState(selectedTorrents.map((item) => item.auto_tmm), stateUnknownForSelection),
  }

  const isOffered = (id: MobileActionId): boolean => {
    switch (id) {
      case "transfer":
        return offer.transfer
      case "share":
        return offer.share
      case "export":
        return supportsTorrentExport
      case "filterCrossSeeds":
        return canFilterCrossSeeds
      case "searchCrossSeeds":
        return Boolean(canCrossSeedSearch && onCrossSeedSearch)
      case "manualCrossSeed":
        return Boolean(onManualCrossSeed)
      case "renameTorrent":
        return supportsRenameTorrent
      case "setComment":
        return supportsSetComment
      default:
        return true
    }
  }

  const isDisabled = (id: MobileActionId): boolean => {
    switch (id) {
      case "filterCrossSeeds":
        return isFilteringCrossSeeds || selectedTorrents.length !== 1
      case "searchCrossSeeds":
        return effectiveSelectionCount !== 1 || !singleSelectedTorrent || isCrossSeedSearching
      case "manualCrossSeed":
        return effectiveSelectionCount !== 1 || !singleSelectedTorrent || singleSelectedTorrent.progress < 1
      case "export":
        return isExporting
      case "renameTorrent":
        return effectiveSelectionCount !== 1
      default:
        return false
    }
  }

  const disabledReason = (id: MobileActionId): string | undefined => {
    if (id === "manualCrossSeed" && effectiveSelectionCount === 1 && singleSelectedTorrent && singleSelectedTorrent.progress < 1) {
      return t("mobileCards.actionsSheet.completeOnlyHint")
    }
    if (id === "renameTorrent") {
      return t("mobileCards.actionsSheet.summaries.singleTorrentOnly")
    }
    return undefined
  }

  const handleOpenChange = (nextOpen: boolean) => {
    dispatch({ type: "reset" })
    onOpenChange(nextOpen)
  }

  const runBulk = (pick: BulkActionPick) => {
    dispatch({ type: "reset" })
    onPickBulkAction(pick)
  }

  const handleActionIntent = (id: MobileActionId) => {
    if (id === "share") prefetchShareSettings()
  }

  const runCopy = (copyAction: () => void) => {
    dispatch({ type: "reset" })
    onOpenChange(false)
    copyAction()
  }

  const runAction = (id: MobileActionId) => {
    if (isDisabled(id)) return

    if (isMobileFlagActionId(id)) {
      const current = flagStates[id]
      if (current.mixed) {
        dispatch({ type: "toggleMixedPin", flag: id })
        return
      }
      runBulk(flagBulkAction(id, !current.allEnabled))
      return
    }

    switch (id) {
      case "recheck":
        runBulk({ action: "recheck" })
        return
      case "reannounce":
        runBulk({ action: "reannounce" })
        return
      case "topPriority":
        runBulk({ action: "topPriority" })
        return
      case "increasePriority":
        runBulk({ action: "increasePriority" })
        return
      case "decreasePriority":
        runBulk({ action: "decreasePriority" })
        return
      case "bottomPriority":
        runBulk({ action: "bottomPriority" })
        return
      case "filterCrossSeeds":
        dispatch({ type: "reset" })
        onFilterCrossSeeds()
        onOpenChange(false)
        return
      case "searchCrossSeeds":
        if (!singleSelectedTorrent || !onCrossSeedSearch) return
        dispatch({ type: "reset" })
        onCrossSeedSearch(singleSelectedTorrent)
        onOpenChange(false)
        return
      case "manualCrossSeed":
        if (!singleSelectedTorrent || !onManualCrossSeed) return
        dispatch({ type: "reset" })
        onManualCrossSeed(singleSelectedTorrent)
        onOpenChange(false)
        return
      case "setShareLimit":
        runBulk({ action: "setShareLimit" })
        return
      case "setSpeedLimits":
        runBulk({ action: "setSpeedLimits" })
        return
      case "setLocation":
        runBulk({ action: "setLocation" })
        return
      case "transfer":
        runBulk({ action: "transfer" })
        return
      case "share":
        runBulk({ action: "share" })
        return
      case "export":
        runBulk({ action: "export" })
        return
      case "renameTorrent":
        runBulk({ action: "renameTorrent" })
        return
      case "setComment":
        runBulk({ action: "setComment" })
        return
      case "copyName":
        runCopy(copy.copyNames)
        return
      case "copyHash":
        runCopy(copy.copyHashes)
        return
      case "copyFullPath":
        runCopy(copy.copyFullPaths)
        return
      case "copyMagnetLink":
        runCopy(copy.copyMagnetLinks)
        return
    }
  }

  const handleTogglePin = (id: MobileActionId) => {
    if (!settingsSettled) return
    const result = togglePinnedMobileAction(pinnedActions, id)
    if (result.changed === "full") {
      toast.info(t("mobileCards.actionsSheet.pinned.maxReached", { max: formatCount(MAX_PINNED_MOBILE_ACTIONS) }))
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
    <BottomSheet
      open={open}
      onOpenChange={handleOpenChange}
      title={activeGroup
        ? groupTitle(activeGroup.id, t)
        : isAllSelected
          ? t("mobileCards.actionsForAll", { count: effectiveSelectionCount, total: formatCount(effectiveSelectionCount) })
          : t("mobileCards.actionsForCount", { count: effectiveSelectionCount, total: formatCount(effectiveSelectionCount) })}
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
          disabledReason={(id) => disabledReason(id)}
          onRunAction={runAction}
          onActionIntent={handleActionIntent}
          onRunBulk={runBulk}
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
            onToggleEditPins={() => dispatch({ type: "toggleEditPins" })}
            onTogglePin={handleTogglePin}
            onRunAction={runAction}
            onActionIntent={handleActionIntent}
            onRunBulk={runBulk}
          />

          <Button
            type="button"
            variant="destructive"
            onClick={() => runBulk({ action: "delete" })}
            onPointerDown={onDeleteIntent}
            onFocus={onDeleteIntent}
            className="mt-0.5 w-full"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t("managementBar.delete")}
          </Button>
        </div>
      )}
    </BottomSheet>
  )
}
