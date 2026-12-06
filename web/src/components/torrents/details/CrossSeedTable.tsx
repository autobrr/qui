/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TablePlaceholder } from "@/components/kit/Placeholder"
import { SelectionBar } from "@/components/kit/SelectionBar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { LoadingNote } from "@/components/ui/loading-note"
import { Checkbox } from "@/components/ui/checkbox"
import { Progress } from "@/components/ui/progress"
import { SortIcon } from "@/components/ui/sort-icon"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { getMatchTypeLabel, isHardlinkManaged, type CrossSeedTorrent } from "@/lib/cross-seed-utils"
import { useIncognito } from "@/lib/incognito"
import { getStatusBadgeProps } from "@/lib/torrent-table/row-display"
import { cn, formatBytes } from "@/lib/utils"
import type { Instance } from "@/types"
import {
  createColumnHelper,
  flexRender,
  useTable,
  type SortingState
} from "@tanstack/react-table"
import { sortableDetailsTableFeatures } from "../tanstackTableFeatures"
import { ChevronRight, Loader2, Trash2 } from "lucide-react"
import { memo, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

interface CrossSeedTableProps {
  matches: CrossSeedTorrent[]
  loading: boolean
  loadFailed: boolean
  selectedTorrents: Set<string>
  onToggleSelection: (key: string) => void
  onSelectAll: () => void
  onDeselectAll: () => void
  onDeleteMatches: () => void
  onDeleteCurrent: () => void
  instanceById: Map<number, Instance>
  onNavigateToTorrent?: (instanceId: number, torrentHash: string) => void
}

const columnHelper = createColumnHelper<typeof sortableDetailsTableFeatures, CrossSeedTorrent>()

export const CrossSeedTable = memo(function CrossSeedTable({
  matches,
  loading,
  loadFailed,
  selectedTorrents,
  onToggleSelection,
  onSelectAll,
  onDeselectAll,
  onDeleteMatches,
  onDeleteCurrent,
  instanceById,
  onNavigateToTorrent,
}: CrossSeedTableProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [sorting, setSorting] = useState<SortingState>([])
  const { data: trackerIcons } = useTrackerIcons()
  const { data: trackerCustomizations } = useTrackerCustomizations()

  const trackerDisplayNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const custom of trackerCustomizations ?? []) {
      for (const domain of custom.domains) {
        map.set(domain.toLowerCase(), custom.displayName)
      }
    }
    return map
  }, [trackerCustomizations])

  const columns = useMemo(() => columnHelper.columns([
    columnHelper.display({
      id: "select",
      header: () => null,
      cell: ({ row }) => {
        const key = `${row.original.instanceId}-${row.original.hash}`
        return (
          <Checkbox
            checked={selectedTorrents.has(key)}
            onCheckedChange={() => onToggleSelection(key)}
            aria-label={t("detailsPanel.crossSeed.selectTorrent", { name: incognito.torrentName(row.original) })}
            className="h-3.5 w-3.5"
          />
        )
      },
      size: 30,
    }),
    columnHelper.accessor("name", {
      header: t("crossSeedTable.name"),
      cell: (info) => {
        const name = incognito.torrentName(info.row.original)
        const isHardlink = isHardlinkManaged(info.row.original, instanceById.get(info.row.original.instanceId))
        return (
          <div className="flex items-center gap-1.5 min-w-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="truncate block max-w-[220px]">{name}</span>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-[400px]">
                <p className="text-xs break-all">{name}</p>
              </TooltipContent>
            </Tooltip>
            {isHardlink && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge variant="outline" className="text-[9px] px-1 py-0 shrink-0 bg-chart-2/10 border-chart-2/40">
                    {t("crossSeedTable.hardlink")}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>
                  <p className="text-xs">{t("crossSeedTable.hardlinkTooltip")}</p>
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        )
      },
      size: 300,
    }),
    columnHelper.accessor("instanceName", {
      header: t("crossSeedTable.instance"),
      cell: (info) => (
        <span className="truncate block">{info.getValue()}</span>
      ),
      size: 70,
    }),
    columnHelper.accessor("matchType", {
      header: t("crossSeedTable.match"),
      cell: (info) => {
        const { label, description } = getMatchTypeLabel(info.getValue() as string, t)
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-muted-foreground cursor-help">{label}</span>
            </TooltipTrigger>
            <TooltipContent>
              <p className="text-xs">{description}</p>
            </TooltipContent>
          </Tooltip>
        )
      },
      size: 70,
    }),
    columnHelper.accessor("tracker", {
      header: t("crossSeedTable.tracker"),
      cell: (info) => {
        const tracker = incognito.tracker(info.getValue())
        if (!tracker) return <span className="text-muted-foreground">-</span>

        let hostname: string
        try {
          hostname = new URL(tracker).hostname
        } catch {
          hostname = tracker
        }

        const displayName = incognito.on ? hostname : trackerDisplayNames.get(hostname.toLowerCase()) || hostname

        return (
          <div className="flex items-center gap-1.5">
            <TrackerIconImage tracker={hostname} trackerIcons={trackerIcons} />
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="truncate block max-w-[100px] text-muted-foreground">
                  {displayName}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-xs">{displayName}</p>
              </TooltipContent>
            </Tooltip>
          </div>
        )
      },
      size: 130,
    }),
    columnHelper.accessor("state", {
      header: t("crossSeedTable.status"),
      cell: (info) => {
        const { label, variant, className } = getStatusBadgeProps(info.row.original, true, t)
        return (
          <Badge variant={variant} className={cn("text-10 px-1.5 py-0", className)}>
            {label}
          </Badge>
        )
      },
      size: 90,
    }),
    columnHelper.accessor("progress", {
      header: t("crossSeedTable.progress"),
      cell: (info) => {
        const progress = info.getValue() * 100
        const isComplete = progress === 100
        return (
          <div className="flex items-center gap-1.5">
            <Progress value={progress} className="h-1.5 w-14" />
            <span className={cn("tabular-nums text-10", isComplete ? "text-success" : "text-muted-foreground")}>
              {progress.toFixed(0)}%
            </span>
          </div>
        )
      },
      size: 85,
    }),
    columnHelper.accessor("size", {
      header: t("crossSeedTable.size"),
      cell: (info) => (
        <span className="tabular-nums">{formatBytes(info.getValue())}</span>
      ),
      size: 80,
    }),
    columnHelper.accessor("save_path", {
      header: t("crossSeedTable.savePath"),
      cell: (info) => {
        const path = info.getValue()
        if (!path) return <span className="text-muted-foreground">-</span>
        const shownPath = incognito.savePath(path)
        return (
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="truncate block max-w-[100px] text-muted-foreground font-mono text-10">
                  {shownPath}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-[400px]">
                <p className="text-xs font-mono break-all">{shownPath}</p>
              </TooltipContent>
            </Tooltip>
            <CopyButton value={path} label={t("crossSeedTable.savePath")} className="h-5 w-5" iconClassName="h-3 w-3" />
          </div>
        )
      },
      size: 130,
    }),
    ...(onNavigateToTorrent ? [columnHelper.display({
      id: "open",
      header: () => <span className="sr-only">{t("crossSeedTable.open")}</span>,
      cell: ({ row }) => {
        const label = t("detailsPanel.crossSeed.openTorrent", { name: incognito.torrentName(row.original) })
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="size-6" aria-label={label} onClick={() => onNavigateToTorrent(row.original.instanceId, row.original.hash)}>
                <ChevronRight />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("crossSeedTable.open")}</TooltipContent>
          </Tooltip>
        )
      },
      size: 40,
    })] : []),
  ]), [incognito, selectedTorrents, onToggleSelection, trackerDisplayNames, trackerIcons, instanceById, onNavigateToTorrent, t])

  const table = useTable({
    features: sortableDetailsTableFeatures,
    data: matches,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
  })

  if (loading && matches.length === 0) {
    return <TablePlaceholder rows={4} columns={5} />
  }

  if (loadFailed) {
    return (
      <div className="flex items-center justify-center h-full text-destructive text-sm">
        {t("crossSeedTable.loadFailed")}
      </div>
    )
  }

  if (matches.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        {t("crossSeedTable.noMatches")}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b text-xs gap-2">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">
            {t("crossSeedTable.matchCount", { count: matches.length })}
          </span>
          {loading && <LoadingNote className="flex"><Loader2 aria-hidden="true" className="h-3 w-3 animate-spin text-muted-foreground" /></LoadingNote>}
        </div>
        <div className="flex items-center gap-1">
          {selectedTorrents.size < matches.length && (
            <Button variant="ghost" size="xs" onClick={onSelectAll}>
              {t("detailsPanel.selectAll")}
            </Button>
          )}
          <Button variant="outline" size="xs" onClick={onDeleteCurrent}>
            <Trash2 />
            {t("crossSeedTable.deleteThisTorrent")}
          </Button>
        </div>
      </div>

      <Table stickyHeader containerClassName="flex-1 min-h-0 scrollbar-thin" className="min-w-[800px] text-xs">
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => (
                <TableHead
                  key={header.id}
                  className={cn(
                    "h-auto px-2 py-1.5 text-muted-foreground select-none",
                    header.column.getCanSort() && "cursor-pointer hover:bg-muted/50"
                  )}
                  style={{ width: header.getSize() }}
                  onClick={header.column.getToggleSortingHandler()}
                >
                  <div className="flex items-center gap-1">
                    {flexRender(header.column.columnDef.header, header.getContext())}
                    {header.column.getCanSort() && (
                      <SortIcon sorted={header.column.getIsSorted()} />
                    )}
                  </div>
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={cn(
                "border-border/50 hover:bg-muted/30",
                onNavigateToTorrent && "cursor-pointer"
              )}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button, [role=\"checkbox\"]")) return
                if (onNavigateToTorrent) {
                  onNavigateToTorrent(row.original.instanceId, row.original.hash)
                }
              }}
            >
              {row.getAllCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className="px-2 py-1.5 whitespace-normal"
                  style={{ width: cell.column.getSize() }}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {selectedTorrents.size > 0 && (
        <SelectionBar
          label={t("crossSeedTable.selectionLabel")}
          summary={t("crossSeedTable.selectedCount", { selected: selectedTorrents.size, total: matches.length })}
          onClear={onDeselectAll}
        >
          <Button variant="destructive" size="sm" onClick={onDeleteMatches}>
            <Trash2 />
            {t("crossSeedTable.deleteMatches", { count: selectedTorrents.size })}
          </Button>
        </SelectionBar>
      )}
    </div>
  )
})
