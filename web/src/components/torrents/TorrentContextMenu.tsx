/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from "@/components/ui/context-menu"
import { prefetchTorrentContextMenu } from "@/hooks/torrent-table/prefetchContextMenu"
import { isBulkActionOffered, type BulkActionCanRun, type BulkActionPick } from "@/lib/bulk-actions"
import { hasScheduledDelete, scheduledDeleteCountSuffix } from "@/lib/scheduled-delete"
import type { ActionTarget } from "@/lib/torrent-selection"
import { getToggleSelectionState } from "@/lib/torrent-utils"
import type { Torrent } from "@/types"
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
import { bulkActionCommands } from "./bulk-actions/useBulkActionCommands"
import { CommandEntry } from "./CommandEntry"
import { CategorySubmenu } from "./CategorySubmenu"
import { ExternalProgramsSubmenu } from "./ExternalProgramsSubmenu"
import { QueueSubmenu } from "./QueueSubmenu"
import type { TorrentEntries } from "./useTorrentEntryCommands"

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
  commandsFor: (row: Torrent) => TorrentEntries
  onPick: (pick: BulkActionPick) => void
  onWarm?: (action: BulkWarmAction) => void
  canRun: BulkActionCanRun
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export type TorrentRowMenuProps = Omit<TorrentContextMenuProps, "children" | "torrent" | "isSelected" | "open" | "onOpenChange">

type TorrentContextMenuBodyProps = Omit<TorrentContextMenuProps, "children" | "torrent" | "open" | "onOpenChange"> & {
  torrent: Torrent
}

const TorrentContextMenuBody = memo(function TorrentContextMenuBody({
  instanceId,
  readOnly = false,
  torrent,
  isSelected,
  actionTarget,
  commandsFor,
  onPick,
  onWarm,
  canRun,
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

  const commands = {
    ...bulkActionCommands({ getActionTarget: () => actionTarget, canRun, pick: onPick, warm: onWarm }),
    ...commandsFor(torrent),
  }
  const search = commands["torrent.search-cross-seeds"]
  const manual = commands["torrent.manual-cross-seed"]
  const filter = commands["torrent.filter-cross-seeds"]
  const incomplete = !manual.availability.canRun && manual.availability.reason === "incomplete"
  const filtering = !filter.availability.canRun && filter.availability.reason === "pending"

  const stateUnknownForSelection = isAllSelected && torrents.length < effectiveSelectionCount

  const { allEnabled: allForceStarted, mixed: forceStartMixed } = getToggleSelectionState(torrents.map(t => t.force_start), stateUnknownForSelection)
  const { allEnabled, mixed } = getToggleSelectionState(torrents.map(t => t.auto_tmm), stateUnknownForSelection)
  const { allEnabled: allSeqDlEnabled, mixed: seqDlMixed } = getToggleSelectionState(torrents.map(t => t.seq_dl), stateUnknownForSelection)

  const supportsInstanceScopedActions = instanceId > 0
  const renameAvailability = commands["torrent.rename"].availability
  const scheduledCount = torrents.filter(hasScheduledDelete).length
  const countSuffix = count > 1 ? ` (${count})` : ""
  const runState = selectionRunState(torrents, stateUnknownForSelection)
  const showsCrossSeed = [search, manual, filter].some(command => isBulkActionOffered(command.availability))

  const copyItems = (
    <>
      <CommandEntry commands={commands} id="torrent.copy-name">
        {t("contextMenu.copyName")}
      </CommandEntry>
      <CommandEntry commands={commands} id="torrent.copy-hash">
        {t("contextMenu.copyHash")}
      </CommandEntry>
      <CommandEntry commands={commands} id="torrent.copy-full-path">
        {t("contextMenu.copyFullPath")}
      </CommandEntry>
      <CommandEntry commands={commands} id="torrent.copy-magnet-link">
        {t("contextMenu.copyMagnetLink")}
      </CommandEntry>
    </>
  )

  return (
    <ContextMenuContent
      alignOffset={8}
      collisionPadding={10}
      className="ml-2"
    >
      <CommandEntry commands={commands} id="torrent.view-details">
        {t("contextMenu.viewDetails")}
      </CommandEntry>
      <ContextMenuSeparator />
      {readOnly ? copyItems : (
        <>
          {runState !== "running" && (
            <CommandEntry commands={commands} id="torrent.resume">
              <Play className="mr-2 h-4 w-4" />
              {t("contextMenu.resume")}{countSuffix}
            </CommandEntry>
          )}
          {runState !== "stopped" && (
            <CommandEntry commands={commands} id="torrent.pause">
              <Pause className="mr-2 h-4 w-4" />
              {t("contextMenu.pause")}{countSuffix}
            </CommandEntry>
          )}
          {forceStartMixed ? (
            <>
              <CommandEntry commands={commands} id="torrent.force-start-on">
                <FastForward className="mr-2 h-4 w-4" />
                {t("contextMenu.forceStart")} {mixedLabel}
              </CommandEntry>
              <CommandEntry commands={commands} id="torrent.force-start-off">
                <FastForward className="mr-2 h-4 w-4" />
                {t("contextMenu.disableForceStart")} {mixedLabel}
              </CommandEntry>
            </>
          ) : (
            <CommandEntry commands={commands} id={allForceStarted ? "torrent.force-start-off" : "torrent.force-start-on"}>
              <FastForward className="mr-2 h-4 w-4" />
              {allForceStarted ? t("contextMenu.disableForceStart") : t("contextMenu.forceStart")}{countSuffix}
            </CommandEntry>
          )}
          <CommandEntry commands={commands} id="torrent.recheck">
            <CheckCircle className="mr-2 h-4 w-4" />
            {count > 1 ? t("managementBar.forceRecheckDialog") : t("contextMenu.forceRecheck")}{countSuffix}
          </CommandEntry>
          <CommandEntry commands={commands} id="torrent.reannounce">
            <Radio className="mr-2 h-4 w-4" />
            {count > 1 ? t("managementBar.reannounceDialog") : t("contextMenu.reannounce")}{countSuffix}
          </CommandEntry>
          <QueueSubmenu type="context" hashCount={count} commands={commands} />
          <ContextMenuSeparator />
          <CommandEntry commands={commands} id="torrent.set-tags">
            <Tag className="mr-2 h-4 w-4" />
            {t("contextMenu.setTags")}{countSuffix}
          </CommandEntry>
          <BulkCategorySubmenu
            hashCount={count}
            onPick={onPick}
            currentCategory={torrent.category}
          />
          <CommandEntry commands={commands} id="torrent.set-location">
            <FolderOpen className="mr-2 h-4 w-4" />
            {t("contextMenu.setLocation")}{countSuffix}
          </CommandEntry>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Gauge className="mr-4 h-4 w-4" />
              {t("contextMenu.limits")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <CommandEntry commands={commands} id="torrent.set-share-limits">
                <Sprout className="mr-2 h-4 w-4" />
                {t("contextMenu.setShareLimits")}{countSuffix}
              </CommandEntry>
              <CommandEntry commands={commands} id="torrent.set-speed-limits">
                <Gauge className="mr-2 h-4 w-4" />
                {t("contextMenu.setSpeedLimits")}{countSuffix}
              </CommandEntry>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {showsCrossSeed && (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <GitBranch className="mr-4 h-4 w-4" />
                {t("contextMenu.crossSeed")}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <CommandEntry hideIfNotOffered commands={commands} id="torrent.search-cross-seeds">
                  <Search className="mr-2 h-4 w-4" />
                  {t("contextMenu.searchCrossSeeds")}
                </CommandEntry>
                <CommandEntry hideIfNotOffered commands={commands} id="torrent.manual-cross-seed">
                  <FileUp className="mr-2 h-4 w-4" />
                  {incomplete ? (
                    <span className="text-muted-foreground">{t("contextMenu.manualCrossSeedIncomplete")}</span>
                  ) : t("contextMenu.manualCrossSeed")}
                </CommandEntry>
                <CommandEntry hideIfNotOffered commands={commands} id="torrent.filter-cross-seeds">
                  <GitBranch className="mr-2 h-4 w-4" />
                  {count > 1 ? (
                    <span className="text-muted-foreground">{t("contextMenu.filterCrossSeedsSingleOnly")}</span>
                  ) : (
                    <>{t("contextMenu.filterCrossSeeds")}</>
                  )}
                  {filtering && <span className="ml-1 text-xs text-muted-foreground">...</span>}
                </CommandEntry>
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
                  <CommandEntry commands={commands} id="torrent.sequential-download-on">
                    <Blocks className="mr-2 h-4 w-4" />
                    {t("contextMenu.enableSequentialDownload")} {mixedLabel}
                  </CommandEntry>
                  <CommandEntry commands={commands} id="torrent.sequential-download-off">
                    <Blocks className="mr-2 h-4 w-4" />
                    {t("contextMenu.disableSequentialDownload")} {mixedLabel}
                  </CommandEntry>
                </>
              ) : (
                <CommandEntry commands={commands} id={allSeqDlEnabled ? "torrent.sequential-download-off" : "torrent.sequential-download-on"}>
                  <Blocks className="mr-2 h-4 w-4" />
                  {allSeqDlEnabled ? t("contextMenu.disableSequentialDownload") : t("contextMenu.enableSequentialDownload")}{countSuffix}
                </CommandEntry>
              )}
              {mixed ? (
                <>
                  <CommandEntry commands={commands} id="torrent.auto-tmm-on">
                    <Sparkles className="mr-2 h-4 w-4" />
                    {t("contextMenu.enableTmm")} {mixedLabel}
                  </CommandEntry>
                  <CommandEntry commands={commands} id="torrent.auto-tmm-off">
                    <Settings2 className="mr-2 h-4 w-4" />
                    {t("contextMenu.disableTmm")} {mixedLabel}
                  </CommandEntry>
                </>
              ) : (
                <CommandEntry commands={commands} id={allEnabled ? "torrent.auto-tmm-off" : "torrent.auto-tmm-on"}>
                  {allEnabled ? <Settings2 className="mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {allEnabled ? t("contextMenu.disableTmm") : t("contextMenu.enableTmm")}{countSuffix}
                </CommandEntry>
              )}
              <CommandEntry hideIfNotOffered commands={commands} id="torrent.rename">
                <Pencil className="mr-2 h-4 w-4" />
                {!renameAvailability.canRun && renameAvailability.reason === "single-only" ? (
                  <span className="text-muted-foreground">{t("contextMenu.renameSingleOnly")}</span>
                ) : t("renameSubmenu.renameTorrent")}
              </CommandEntry>
              <CommandEntry hideIfNotOffered commands={commands} id="torrent.set-comment">
                <MessageSquare className="mr-2 h-4 w-4" />
                {t("contextMenu.setComment")}{countSuffix}
              </CommandEntry>
              {supportsInstanceScopedActions && <ExternalProgramsSubmenu instanceId={instanceId} hashes={hashes} />}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <CommandEntry hideIfNotOffered commands={commands} id="torrent.export">
            <Download className="mr-2 h-4 w-4" />
            {count > 1 ? t("contextMenu.exportTorrents", { count }) : t("contextMenu.exportTorrent")}
          </CommandEntry>
          <CommandEntry hideIfNotOffered commands={commands} id="torrent.transfer">
            <ArrowRightLeft className="mr-2 h-4 w-4" />
            {t("contextMenu.transferToInstance")}
          </CommandEntry>
          <CommandEntry hideIfNotOffered commands={commands} id="torrent.share">
            <Share2 className="mr-2 h-4 w-4" />
            {t("contextMenu.shareWithSomeone")}
          </CommandEntry>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Copy className="mr-4 h-4 w-4" />
              {t("contextMenu.copy")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {copyItems}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          {scheduledCount > 0 && (
            <CommandEntry hideIfNotOffered commands={commands} id="torrent.cancel-scheduled-delete">
              <TimerOff className="mr-2 h-4 w-4" />
              {t("scheduledDelete.cancel")}{scheduledDeleteCountSuffix(scheduledCount, count, stateUnknownForSelection)}
            </CommandEntry>
          )}
          <CommandEntry commands={commands} id="torrent.delete" destructive>
            <Trash2 className="mr-2 h-4 w-4" />
            {t("contextMenu.delete")}{countSuffix}
          </CommandEntry>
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
