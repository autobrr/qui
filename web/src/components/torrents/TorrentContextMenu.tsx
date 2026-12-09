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
import { useInstancesSupport, type CapabilityFlag } from "@/hooks/useInstanceCapabilities"
import { prefetchTorrentContextMenu } from "@/hooks/torrent-table/prefetchContextMenu"
import { queryClient } from "@/lib/query-client"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import { actionTargetInstanceIds, type ActionTarget } from "@/lib/torrent-selection"
import { getToggleSelectionState } from "@/lib/torrent-utils"
import type { InstanceCapabilities, Torrent, TorrentFilters } from "@/types"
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
  Trash2,
  CalendarX2
} from "lucide-react"
import { cancelScheduled, useScheduledHashes } from "./DeleteLaterPrototype"
import { memo, useCallback, useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { TORRENT_ACTIONS } from "./bulk-actions/bulk-action-requests"
import type { BulkActionPick, BulkWarmAction } from "./bulk-actions/bulk-action-state"
import { useBulkActionCategories } from "./bulk-actions/bulk-actions-context"
import { CategorySubmenu } from "./CategorySubmenu"
import { ExternalProgramsSubmenu } from "./ExternalProgramsSubmenu"
import { QueueSubmenu } from "./QueueSubmenu"
import { prefetchShareSettings } from "./share-prefetch"
import { transferShareOffer } from "./transfer-share-offer"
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
  isPending?: boolean
  isExporting?: boolean
  capabilities?: InstanceCapabilities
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

function WhenSupported({ instanceIds, capability, children }: { instanceIds: number[] | undefined; capability: CapabilityFlag; children: ReactNode }) {
  return useInstancesSupport(instanceIds, capability) ? children : null
}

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
  isPending = false,
  isExporting = false,
  capabilities,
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
  const scheduledHashes = useScheduledHashes(hashes)

  const targetInstanceIds = useMemo(
    () => useSelection ? actionTargetInstanceIds(actionTarget, _instanceId) : [getTorrentTargetInstanceId(torrent, _instanceId)],
    [useSelection, actionTarget, _instanceId, torrent]
  )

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

  const handleQueueAction = useCallback((action: "topPriority" | "increasePriority" | "decreasePriority" | "bottomPriority") => {
    onPick({ action })
  }, [onPick])

  const handleForceStartToggle = useCallback((enable: boolean) => {
    onPick({ action: TORRENT_ACTIONS.FORCE_START, enable })
  }, [onPick])

  const handleSeqDlToggle = useCallback((enable: boolean) => {
    onPick({ action: TORRENT_ACTIONS.TOGGLE_SEQUENTIAL_DOWNLOAD, enable })
  }, [onPick])

  const handleTmmToggle = useCallback((enable: boolean) => {
    onPick({ action: TORRENT_ACTIONS.TOGGLE_AUTO_TMM, enable })
  }, [onPick])

  const prefetchCrossSeedAnalysis = useCallback(() => {
    if (torrent.progress < 1) return
    void queryClient.prefetchQuery(crossSeedAnalysisQueryOptions(_instanceId, torrent.hash))
  }, [_instanceId, torrent.hash, torrent.progress])

  const supportsInstanceScopedActions = _instanceId > 0
  const offer = transferShareOffer(torrents, count, targetInstanceIds, useSelection && isAllSelected)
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
            <ContextMenuItem onClick={() => onPick({ action: TORRENT_ACTIONS.RESUME })}>
              <Play className="mr-2 h-4 w-4" />
              {t("contextMenu.resume")}{countSuffix}
            </ContextMenuItem>
          )}
          {runState !== "stopped" && (
            <ContextMenuItem onClick={() => onPick({ action: TORRENT_ACTIONS.PAUSE })}>
              <Pause className="mr-2 h-4 w-4" />
              {t("contextMenu.pause")}{countSuffix}
            </ContextMenuItem>
          )}
          {forceStartMixed ? (
            <>
              <ContextMenuItem onClick={() => handleForceStartToggle(true)}>
                <FastForward className="mr-2 h-4 w-4" />
                {t("contextMenu.forceStart")} {mixedLabel}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => handleForceStartToggle(false)}>
                <FastForward className="mr-2 h-4 w-4" />
                {t("contextMenu.disableForceStart")} {mixedLabel}
              </ContextMenuItem>
            </>
          ) : (
            <ContextMenuItem onClick={() => handleForceStartToggle(!allForceStarted)}>
              <FastForward className="mr-2 h-4 w-4" />
              {allForceStarted ? t("contextMenu.disableForceStart") : t("contextMenu.forceStart")}{countSuffix}
            </ContextMenuItem>
          )}
          <ContextMenuItem onClick={() => onPick({ action: TORRENT_ACTIONS.RECHECK })}>
            <CheckCircle className="mr-2 h-4 w-4" />
            {count > 1 ? t("managementBar.forceRecheckDialog") : t("contextMenu.forceRecheck")}{countSuffix}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => onPick({ action: TORRENT_ACTIONS.REANNOUNCE })}>
            <Radio className="mr-2 h-4 w-4" />
            {count > 1 ? t("managementBar.reannounceDialog") : t("contextMenu.reannounce")}{countSuffix}
          </ContextMenuItem>
          <QueueSubmenu
            type="context"
            hashCount={count}
            onQueueAction={handleQueueAction}
          />
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => onPick({ action: "setTags" })}
            onPointerDown={() => onWarm?.("setTags")}
            onFocus={() => onWarm?.("setTags")}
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
            onClick={() => onPick({ action: "setLocation" })}
            disabled={isPending}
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
              <ContextMenuItem onClick={() => onPick({ action: "setShareLimit" })}>
                <Sprout className="mr-2 h-4 w-4" />
                {t("contextMenu.setShareLimits")}{countSuffix}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onPick({ action: "setSpeedLimits" })}>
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
                  <ContextMenuItem onClick={() => handleSeqDlToggle(true)}>
                    <Blocks className="mr-2 h-4 w-4" />
                    {t("contextMenu.enableSequentialDownload")} {mixedLabel}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => handleSeqDlToggle(false)}>
                    <Blocks className="mr-2 h-4 w-4" />
                    {t("contextMenu.disableSequentialDownload")} {mixedLabel}
                  </ContextMenuItem>
                </>
              ) : (
                <ContextMenuItem onClick={() => handleSeqDlToggle(!allSeqDlEnabled)}>
                  <Blocks className="mr-2 h-4 w-4" />
                  {allSeqDlEnabled ? t("contextMenu.disableSequentialDownload") : t("contextMenu.enableSequentialDownload")}{countSuffix}
                </ContextMenuItem>
              )}
              {mixed ? (
                <>
                  <ContextMenuItem onClick={() => handleTmmToggle(true)}>
                    <Sparkles className="mr-2 h-4 w-4" />
                    {t("contextMenu.enableTmm")} {mixedLabel}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => handleTmmToggle(false)}>
                    <Settings2 className="mr-2 h-4 w-4" />
                    {t("contextMenu.disableTmm")} {mixedLabel}
                  </ContextMenuItem>
                </>
              ) : (
                <ContextMenuItem onClick={() => handleTmmToggle(!allEnabled)}>
                  {allEnabled ? <Settings2 className="mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {allEnabled ? t("contextMenu.disableTmm") : t("contextMenu.enableTmm")}{countSuffix}
                </ContextMenuItem>
              )}
              {supportsInstanceScopedActions && (capabilities?.supportsRenameTorrent ?? true) && (
                <ContextMenuItem
                  onClick={() => onPick({ action: "renameTorrent" })}
                  disabled={count !== 1}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  {count !== 1 ? (
                    <span className="text-muted-foreground">{t("contextMenu.renameSingleOnly")}</span>
                  ) : t("renameSubmenu.renameTorrent")}
                </ContextMenuItem>
              )}
              <WhenSupported instanceIds={targetInstanceIds} capability="supportsSetComment">
                <ContextMenuItem onClick={() => onPick({ action: "setComment" })}>
                  <MessageSquare className="mr-2 h-4 w-4" />
                  {t("contextMenu.setComment")}{countSuffix}
                </ContextMenuItem>
              </WhenSupported>
              {supportsInstanceScopedActions && <ExternalProgramsSubmenu instanceId={_instanceId} hashes={hashes} />}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <WhenSupported instanceIds={targetInstanceIds} capability="supportsTorrentExport">
            <ContextMenuItem
              onClick={() => onPick({ action: "export" })}
              disabled={isExporting}
            >
              <Download className="mr-2 h-4 w-4" />
              {count > 1 ? t("contextMenu.exportTorrents", { count }) : t("contextMenu.exportTorrent")}
            </ContextMenuItem>
          </WhenSupported>
          {offer.transfer && (
            <ContextMenuItem onClick={() => onPick({ action: "transfer" })}>
              <ArrowRightLeft className="mr-2 h-4 w-4" />
              {t("contextMenu.transferToInstance")}
            </ContextMenuItem>
          )}
          {offer.share && (
            <ContextMenuItem
              onClick={() => onPick({ action: "share" })}
              onPointerEnter={prefetchShareSettings}
              onFocus={prefetchShareSettings}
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
          {scheduledHashes.length > 0 && (
            <ContextMenuItem onClick={() => cancelScheduled(scheduledHashes)}>
              <CalendarX2 className="mr-2 h-4 w-4" />
              Cancel scheduled delete{scheduledHashes.length > 1 ? ` (${scheduledHashes.length})` : ""}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            onClick={() => onPick({ action: TORRENT_ACTIONS.DELETE })}
            onPointerDown={() => onWarm?.("delete")}
            onFocus={() => onWarm?.("delete")}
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
  const onSetCategory = useCallback((category: string) => onPick({ action: "setCategory", category }), [onPick])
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
