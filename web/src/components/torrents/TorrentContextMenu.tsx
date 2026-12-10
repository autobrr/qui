/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from "@/components/ui/context-menu"
import { useCrossSeedFilter } from "@/hooks/useCrossSeedFilter"
import { crossSeedAnalysisQueryOptions } from "@/hooks/useCrossSeedSearch"
import { prefetchTorrentContextMenu } from "@/hooks/torrent-table/prefetchContextMenu"
import { isBulkActionOffered, type BulkActionCanRun, type BulkActionId, type BulkActionPick } from "@/lib/bulk-actions"
import { queryClient } from "@/lib/query-client"
import { hasScheduledDelete, scheduledDeleteCountSuffix } from "@/lib/scheduled-delete"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getToggleSelectionState } from "@/lib/torrent-utils"
import type { Torrent, TorrentFilters } from "@/types"
import {
  ArrowRightLeft,
  Blocks,
  CheckCircle,
  Copy,
  Download,
  FastForward,
  FileUp,
  FolderOpen,
  Gauge,
  GitBranch,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Radio,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Sprout,
  Tag,
  TimerOff,
  Trash2
} from "lucide-react"
import { memo, useCallback, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import type { BulkWarmAction } from "./bulk-actions/bulk-action-state"
import { useBulkActionCategories } from "./bulk-actions/bulk-actions-context"
import { CategorySubmenu } from "./CategorySubmenu"
import { ExternalProgramsSubmenu } from "./ExternalProgramsSubmenu"
import { QueueSubmenu } from "./QueueSubmenu"
import { prefetchShareSettings } from "./share-prefetch"
import { useTorrentCopyActions, type FetchTorrentField } from "./useTorrentCopyActions"

const STOPPED_STATE = /^(paused|stopped)(DL|UP)$/
const FAULT_STATE = /^(error|missingFiles)$/

type RunState = "stopped" | "running" | "mixed"

function selectionRunState(torrents: Torrent[], unknown: boolean): RunState {
  if (unknown || torrents.length === 0 || torrents.some(torrent => FAULT_STATE.test(torrent.state))) return "mixed"
  const stopped = torrents.filter(torrent => STOPPED_STATE.test(torrent.state)).length
  if (stopped === torrents.length) return "stopped"
  return stopped === 0 ? "running" : "mixed"
}

export interface TorrentContextMenuProps {
  children: React.ReactNode
  instanceId: number
  readOnly?: boolean
  torrent: Torrent | null
  isSelected: boolean
  actionTarget: ActionTarget
  onTorrentSelect?: (torrent: Torrent | null) => void
  onPick: (pick: BulkActionPick) => void
  onWarm?: (action: BulkWarmAction) => void
  canRun: BulkActionCanRun
  canCrossSeedSearch?: boolean
  onCrossSeedSearch?: (torrent: Torrent) => void
  isCrossSeedSearching?: boolean
  onManualCrossSeed?: (torrent: Torrent) => void
  onFilterChange?: (filters: TorrentFilters) => void
  onFetchTorrentField?: FetchTorrentField
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export type TorrentRowMenuProps = Omit<TorrentContextMenuProps, "children" | "torrent" | "isSelected" | "open" | "onOpenChange">

type TorrentContextMenuBodyProps = Omit<TorrentContextMenuProps, "children" | "torrent" | "open" | "onOpenChange"> & {
  torrent: Torrent
}

const TorrentContextMenuBody = memo(function TorrentContextMenuBody({
  instanceId: _instanceId,
  readOnly = false,
  torrent,
  isSelected,
  actionTarget,
  onTorrentSelect,
  onPick,
  onWarm,
  canRun,
  canCrossSeedSearch = false,
  onCrossSeedSearch,
  isCrossSeedSearching = false,
  onManualCrossSeed,
  onFilterChange,
  onFetchTorrentField,
}: TorrentContextMenuBodyProps) {
  const { t } = useTranslation("torrents")

  const isAllSelected = actionTarget.kind === "selectAll"
  const effectiveSelectionCount = actionTarget.count
  const useSelection = isSelected || isAllSelected

  const torrents = useMemo(() =>
    useSelection ? actionTarget.previewTorrents : [torrent],
  [useSelection, actionTarget.previewTorrents, torrent]
  )
  const hashes = useMemo(() => torrents.map(t => t.hash), [torrents])

  const count = useSelection ? effectiveSelectionCount : 1
  const mixedLabel = count > 1 ? `${t("contextMenu.mixed")} (${count})` : t("contextMenu.mixed")

  const { isFilteringCrossSeeds, filterCrossSeeds } = useCrossSeedFilter({
    instanceId: _instanceId,
    onFilterChange,
  })

  const handleFilterCrossSeeds = useCallback(() => {
    filterCrossSeeds(torrents)
  }, [filterCrossSeeds, torrents])

  const { copyNames: handleCopyNames, copyHashes: handleCopyHashes, copyFullPaths: handleCopyFullPaths, copyMagnetLinks: handleCopyMagnetLinks } = useTorrentCopyActions({
    instanceId: _instanceId,
    torrents,
    isAllSelected,
    count: effectiveSelectionCount,
    onFetchTorrentField,
  })

  const stateUnknownForSelection = isAllSelected && torrents.length < effectiveSelectionCount

  const { allEnabled: allForceStarted, mixed: forceStartMixed } = getToggleSelectionState(torrents.map(t => t.force_start), stateUnknownForSelection)
  const { allEnabled, mixed } = getToggleSelectionState(torrents.map(t => t.auto_tmm), stateUnknownForSelection)
  const { allEnabled: allSeqDlEnabled, mixed: seqDlMixed } = getToggleSelectionState(torrents.map(t => t.seq_dl), stateUnknownForSelection)

  const handleForceStartToggle = useCallback((enable: boolean) => {
    onPick(enable ? "torrent.force-start-on" : "torrent.force-start-off")
  }, [onPick])

  const handleSeqDlToggle = useCallback((enable: boolean) => {
    onPick(enable ? "torrent.sequential-download-on" : "torrent.sequential-download-off")
  }, [onPick])

  const handleTmmToggle = useCallback((enable: boolean) => {
    onPick(enable ? "torrent.auto-tmm-on" : "torrent.auto-tmm-off")
  }, [onPick])

  const prefetchCrossSeedAnalysis = useCallback(() => {
    if (torrent.progress < 1) return
    void queryClient.prefetchQuery(crossSeedAnalysisQueryOptions(_instanceId, torrent.hash))
  }, [_instanceId, torrent.hash, torrent.progress])

  const supportsInstanceScopedActions = _instanceId > 0
  const availabilityOf = (id: BulkActionId) => canRun(id, actionTarget)
  const renameAvailability = availabilityOf("torrent.rename")
  const setCommentAvailability = availabilityOf("torrent.set-comment")
  const exportAvailability = availabilityOf("torrent.export")
  const transferAvailability = availabilityOf("torrent.transfer")
  const shareAvailability = availabilityOf("torrent.share")
  const cancelScheduledAvailability = availabilityOf("torrent.cancel-scheduled-delete")
  const scheduledCount = torrents.filter(hasScheduledDelete).length
  const countSuffix = count > 1 ? ` (${count})` : ""
  const runState = selectionRunState(torrents, stateUnknownForSelection)
  const canFilterCrossSeeds = Boolean(onFilterChange) && supportsInstanceScopedActions
  const showsCrossSeed = canCrossSeedSearch || Boolean(onManualCrossSeed) || canFilterCrossSeeds

  return (
    <ContextMenuContent
      alignOffset={8}
      collisionPadding={10}
      className="ml-2"
    >
      {readOnly ? (
        <>
          <ContextMenuItem onClick={() => onTorrentSelect?.(torrent)}>
            {t("contextMenu.viewDetails")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={handleCopyNames}>
            {t("contextMenu.copyName")}
          </ContextMenuItem>
          <ContextMenuItem onClick={handleCopyHashes}>
            {t("contextMenu.copyHash")}
          </ContextMenuItem>
          <ContextMenuItem onClick={handleCopyFullPaths}>
            {t("contextMenu.copyFullPath")}
          </ContextMenuItem>
          <ContextMenuItem onClick={handleCopyMagnetLinks}>
            {t("contextMenu.copyMagnetLink")}
          </ContextMenuItem>
        </>
      ) : (
        <>
          <ContextMenuItem onClick={() => onTorrentSelect?.(torrent)}>
            {t("contextMenu.viewDetails")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          {runState !== "running" && (
            <ContextMenuItem
              onClick={() => onPick("torrent.resume")}
              disabled={!availabilityOf("torrent.resume").canRun}
            >
              <Play className="mr-2 h-4 w-4" />
              {t("contextMenu.resume")}{countSuffix}
            </ContextMenuItem>
          )}
          {runState !== "stopped" && (
            <ContextMenuItem
              onClick={() => onPick("torrent.pause")}
              disabled={!availabilityOf("torrent.pause").canRun}
            >
              <Pause className="mr-2 h-4 w-4" />
              {t("contextMenu.pause")}{countSuffix}
            </ContextMenuItem>
          )}
          {forceStartMixed ? (
            <>
              <ContextMenuItem
                onClick={() => handleForceStartToggle(true)}
                disabled={!availabilityOf("torrent.force-start-on").canRun}
              >
                <FastForward className="mr-2 h-4 w-4" />
                {t("contextMenu.forceStart")} {mixedLabel}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => handleForceStartToggle(false)}
                disabled={!availabilityOf("torrent.force-start-off").canRun}
              >
                <FastForward className="mr-2 h-4 w-4" />
                {t("contextMenu.disableForceStart")} {mixedLabel}
              </ContextMenuItem>
            </>
          ) : (
            <ContextMenuItem
              onClick={() => handleForceStartToggle(!allForceStarted)}
              disabled={!availabilityOf(allForceStarted ? "torrent.force-start-off" : "torrent.force-start-on").canRun}
            >
              <FastForward className="mr-2 h-4 w-4" />
              {allForceStarted ? t("contextMenu.disableForceStart") : t("contextMenu.forceStart")}{countSuffix}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            onClick={() => onPick("torrent.recheck")}
            disabled={!availabilityOf("torrent.recheck").canRun}
          >
            <CheckCircle className="mr-2 h-4 w-4" />
            {count > 1 ? t("managementBar.forceRecheckDialog") : t("contextMenu.forceRecheck")}{countSuffix}
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => onPick("torrent.reannounce")}
            disabled={!availabilityOf("torrent.reannounce").canRun}
          >
            <Radio className="mr-2 h-4 w-4" />
            {count > 1 ? t("managementBar.reannounceDialog") : t("contextMenu.reannounce")}{countSuffix}
          </ContextMenuItem>
          <QueueSubmenu
            type="context"
            hashCount={count}
            actionTarget={actionTarget}
            canRun={canRun}
            onQueueAction={onPick}
          />
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => onPick("torrent.set-tags")}
            onPointerDown={() => onWarm?.("setTags")}
            onFocus={() => onWarm?.("setTags")}
            disabled={!availabilityOf("torrent.set-tags").canRun}
          >
            <Tag className="mr-2 h-4 w-4" />
            {t("contextMenu.setTags")}{countSuffix}
          </ContextMenuItem>
          <BulkCategorySubmenu
            hashCount={count}
            onPick={onPick}
            currentCategory={torrent.category}
          />
          <ContextMenuItem
            onClick={() => onPick("torrent.set-location")}
            disabled={!availabilityOf("torrent.set-location").canRun}
          >
            <FolderOpen className="mr-2 h-4 w-4" />
            {t("contextMenu.setLocation")}{countSuffix}
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Gauge className="mr-4 h-4 w-4" />
              {t("contextMenu.limits")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem
                onClick={() => onPick("torrent.set-share-limits")}
                disabled={!availabilityOf("torrent.set-share-limits").canRun}
              >
                <Sprout className="mr-2 h-4 w-4" />
                {t("contextMenu.setShareLimits")}{countSuffix}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => onPick("torrent.set-speed-limits")}
                disabled={!availabilityOf("torrent.set-speed-limits").canRun}
              >
                <Gauge className="mr-2 h-4 w-4" />
                {t("contextMenu.setSpeedLimits")}{countSuffix}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {showsCrossSeed && (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <GitBranch className="mr-4 h-4 w-4" />
                {t("contextMenu.crossSeed")}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {canCrossSeedSearch && (
                  <ContextMenuItem
                    onClick={() => onCrossSeedSearch?.(torrent)}
                    onPointerEnter={prefetchCrossSeedAnalysis}
                    onFocus={prefetchCrossSeedAnalysis}
                    disabled={isCrossSeedSearching}
                  >
                    <Search className="mr-2 h-4 w-4" />
                    {t("contextMenu.searchCrossSeeds")}
                  </ContextMenuItem>
                )}
                {onManualCrossSeed && (
                  <ContextMenuItem
                    onClick={() => onManualCrossSeed(torrent)}
                    disabled={torrent.progress < 1}
                  >
                    <FileUp className="mr-2 h-4 w-4" />
                    {torrent.progress < 1 ? (
                      <span className="text-muted-foreground">{t("contextMenu.manualCrossSeedIncomplete")}</span>
                    ) : t("contextMenu.manualCrossSeed")}
                  </ContextMenuItem>
                )}
                {canFilterCrossSeeds && (
                  <ContextMenuItem
                    onClick={handleFilterCrossSeeds}
                    disabled={isFilteringCrossSeeds || count > 1}
                  >
                    <GitBranch className="mr-2 h-4 w-4" />
                    {count > 1 ? (
                      <span className="text-muted-foreground">{t("contextMenu.filterCrossSeedsSingleOnly")}</span>
                    ) : (
                      <>{t("contextMenu.filterCrossSeeds")}</>
                    )}
                    {isFilteringCrossSeeds && <span className="ml-1 text-xs text-muted-foreground">...</span>}
                  </ContextMenuItem>
                )}
              </ContextMenuSubContent>
            </ContextMenuSub>
          )}
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <MoreHorizontal className="mr-4 h-4 w-4" />
              {t("contextMenu.more")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {seqDlMixed ? (
                <>
                  <ContextMenuItem
                    onClick={() => handleSeqDlToggle(true)}
                    disabled={!availabilityOf("torrent.sequential-download-on").canRun}
                  >
                    <Blocks className="mr-2 h-4 w-4" />
                    {t("contextMenu.enableSequentialDownload")} {mixedLabel}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => handleSeqDlToggle(false)}
                    disabled={!availabilityOf("torrent.sequential-download-off").canRun}
                  >
                    <Blocks className="mr-2 h-4 w-4" />
                    {t("contextMenu.disableSequentialDownload")} {mixedLabel}
                  </ContextMenuItem>
                </>
              ) : (
                <ContextMenuItem
                  onClick={() => handleSeqDlToggle(!allSeqDlEnabled)}
                  disabled={!availabilityOf(allSeqDlEnabled ? "torrent.sequential-download-off" : "torrent.sequential-download-on").canRun}
                >
                  <Blocks className="mr-2 h-4 w-4" />
                  {allSeqDlEnabled ? t("contextMenu.disableSequentialDownload") : t("contextMenu.enableSequentialDownload")}{countSuffix}
                </ContextMenuItem>
              )}
              {mixed ? (
                <>
                  <ContextMenuItem
                    onClick={() => handleTmmToggle(true)}
                    disabled={!availabilityOf("torrent.auto-tmm-on").canRun}
                  >
                    <Sparkles className="mr-2 h-4 w-4" />
                    {t("contextMenu.enableTmm")} {mixedLabel}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => handleTmmToggle(false)}
                    disabled={!availabilityOf("torrent.auto-tmm-off").canRun}
                  >
                    <Settings2 className="mr-2 h-4 w-4" />
                    {t("contextMenu.disableTmm")} {mixedLabel}
                  </ContextMenuItem>
                </>
              ) : (
                <ContextMenuItem
                  onClick={() => handleTmmToggle(!allEnabled)}
                  disabled={!availabilityOf(allEnabled ? "torrent.auto-tmm-off" : "torrent.auto-tmm-on").canRun}
                >
                  {allEnabled ? <Settings2 className="mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {allEnabled ? t("contextMenu.disableTmm") : t("contextMenu.enableTmm")}{countSuffix}
                </ContextMenuItem>
              )}
              {isBulkActionOffered(renameAvailability) && (
                <ContextMenuItem
                  onClick={() => onPick("torrent.rename")}
                  disabled={!renameAvailability.canRun}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  {!renameAvailability.canRun && renameAvailability.reason === "single-only" ? (
                    <span className="text-muted-foreground">{t("contextMenu.renameSingleOnly")}</span>
                  ) : t("renameSubmenu.renameTorrent")}
                </ContextMenuItem>
              )}
              {isBulkActionOffered(setCommentAvailability) && (
                <ContextMenuItem
                  onClick={() => onPick("torrent.set-comment")}
                  disabled={!setCommentAvailability.canRun}
                >
                  <MessageSquare className="mr-2 h-4 w-4" />
                  {t("contextMenu.setComment")}{countSuffix}
                </ContextMenuItem>
              )}
              {supportsInstanceScopedActions && <ExternalProgramsSubmenu instanceId={_instanceId} hashes={hashes} />}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          {isBulkActionOffered(exportAvailability) && (
            <ContextMenuItem
              onClick={() => onPick("torrent.export")}
              disabled={!exportAvailability.canRun}
            >
              <Download className="mr-2 h-4 w-4" />
              {count > 1 ? t("contextMenu.exportTorrents", { count }) : t("contextMenu.exportTorrent")}
            </ContextMenuItem>
          )}
          {isBulkActionOffered(transferAvailability) && (
            <ContextMenuItem
              onClick={() => onPick("torrent.transfer")}
              disabled={!transferAvailability.canRun}
            >
              <ArrowRightLeft className="mr-2 h-4 w-4" />
              {t("contextMenu.transferToInstance")}
            </ContextMenuItem>
          )}
          {isBulkActionOffered(shareAvailability) && (
            <ContextMenuItem
              onClick={() => onPick("torrent.share")}
              onPointerEnter={prefetchShareSettings}
              onFocus={prefetchShareSettings}
              disabled={!shareAvailability.canRun}
            >
              <Share2 className="mr-2 h-4 w-4" />
              {t("contextMenu.shareWithSomeone")}
            </ContextMenuItem>
          )}
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Copy className="mr-4 h-4 w-4" />
              {t("contextMenu.copy")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem onClick={handleCopyNames}>
                {t("contextMenu.copyName")}
              </ContextMenuItem>
              <ContextMenuItem onClick={handleCopyHashes}>
                {t("contextMenu.copyHash")}
              </ContextMenuItem>
              <ContextMenuItem onClick={handleCopyFullPaths}>
                {t("contextMenu.copyFullPath")}
              </ContextMenuItem>
              <ContextMenuItem onClick={handleCopyMagnetLinks}>
                {t("contextMenu.copyMagnetLink")}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          {isBulkActionOffered(cancelScheduledAvailability) && scheduledCount > 0 && (
            <ContextMenuItem
              onClick={() => onPick("torrent.cancel-scheduled-delete")}
              disabled={!cancelScheduledAvailability.canRun}
            >
              <TimerOff className="mr-2 h-4 w-4" />
              {t("scheduledDelete.cancel")}{scheduledDeleteCountSuffix(scheduledCount, count, stateUnknownForSelection)}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            onClick={() => onPick("torrent.delete")}
            onPointerDown={() => onWarm?.("delete")}
            onFocus={() => onWarm?.("delete")}
            disabled={!availabilityOf("torrent.delete").canRun}
            className="text-destructive"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {t("contextMenu.delete")}{countSuffix}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )
})

export const TorrentContextMenu = memo(function TorrentContextMenu({
  children,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  torrent,
  ...rest
}: TorrentContextMenuProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (isControlled) {
      controlledOnOpenChange?.(nextOpen)
      return
    }
    if (nextOpen && !torrent) {
      return
    }
    setUncontrolledOpen(nextOpen)
    if (nextOpen && torrent) {
      prefetchTorrentContextMenu(rest.instanceId, rest.readOnly ?? false, torrent, rest.isSelected, rest.actionTarget)
    }
  }, [isControlled, controlledOnOpenChange, torrent, rest.instanceId, rest.readOnly, rest.isSelected, rest.actionTarget])

  return (
    <ContextMenu open={isOpen} onOpenChange={handleOpenChange}>
      <ContextMenuTrigger asChild>
        {children}
      </ContextMenuTrigger>
      {isOpen && torrent && (
        <TorrentContextMenuBody {...rest} torrent={torrent} />
      )}
    </ContextMenu>
  )
})

function BulkCategorySubmenu({ hashCount, onPick, currentCategory }: {
  hashCount: number
  onPick: (pick: BulkActionPick) => void
  currentCategory?: string
}) {
  const { categories, useSubcategories } = useBulkActionCategories()
  const onSetCategory = useCallback((category: string) => onPick({ kind: "category", category }), [onPick])
  return (
    <CategorySubmenu
      type="context"
      hashCount={hashCount}
      availableCategories={categories}
      onSetCategory={onSetCategory}
      currentCategory={currentCategory}
      useSubcategories={useSubcategories}
    />
  )
}
