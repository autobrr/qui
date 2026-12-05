/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { containsLinks, renderTextWithLinks } from "@/lib/linkUtils"
import { getTrackerStatusBadge } from "@/lib/tracker-utils"
import { cn, formatCount } from "@/lib/utils"
import type { TorrentTracker } from "@/types"
import {
  createColumnHelper,
  flexRender,
  type SortingState,
  useTable
} from "@tanstack/react-table"
import { sortableDetailsTableFeatures } from "../tanstackTableFeatures"
import { SortIcon } from "@/components/ui/sort-icon"
import { memo, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { LoadingRows } from "./LoadingRows"
import { RowActionsMenu } from "./RowActions"
import { TrackerContextMenu } from "./TrackerContextMenu"
import { trackerRowActions } from "./tracker-row-actions"

interface TrackersTableProps {
  trackers: TorrentTracker[] | undefined
  loading: boolean
  onEditTracker?: (tracker: TorrentTracker) => void
  supportsTrackerEditing?: boolean
}

const columnHelper = createColumnHelper<typeof sortableDetailsTableFeatures, TorrentTracker>()

function getColumnStyle(meta: unknown, size?: number) {
  const columnMeta = meta as { fullWidth?: boolean }
  if (columnMeta?.fullWidth) {
    return { width: "100%" }
  }
  if (size) {
    return { width: size }
  }
  return undefined
}

export const TrackersTable = memo(function TrackersTable({
  trackers,
  loading,
  onEditTracker,
  supportsTrackerEditing = false,
}: TrackersTableProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [sorting, setSorting] = useState<SortingState>([{ id: "status", desc: false }])
  const { data: trackerIcons } = useTrackerIcons()

  const columns = useMemo(() => columnHelper.columns([
    columnHelper.accessor("status", {
      header: t("trackersTable.status"),
      cell: (info) => getTrackerStatusBadge(info.getValue(), true),
      size: 90,
      sortFn: (rowA, rowB) => {
        const a = rowA.original.status
        const b = rowB.original.status
        if (a === 0 && b !== 0) return 1
        if (b === 0 && a !== 0) return -1
        return a - b
      },
    }),
    columnHelper.accessor("url", {
      header: t("trackersTable.tracker"),
      cell: (info) => {
        const fullUrl = incognito.tracker(info.getValue())

        let hostname: string
        let isValidUrl = false
        try {
          hostname = new URL(fullUrl).hostname
          isValidUrl = true
        } catch {
          hostname = fullUrl
        }

        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <TrackerIconImage tracker={hostname} trackerIcons={trackerIcons} />
            {isValidUrl ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="font-mono text-xs">
                    {hostname}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-[500px]">
                  <p className="font-mono text-xs break-all">{fullUrl}</p>
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className="font-mono text-xs">{hostname}</span>
            )}
          </div>
        )
      },
    }),
    columnHelper.accessor("msg", {
      header: t("trackersTable.message"),
      meta: { fullWidth: true },
      cell: (info) => {
        const msg = incognito.trackerMessage(info.getValue())
        if (!msg) return <span className="text-muted-foreground">-</span>

        const hasLinks = containsLinks(msg)

        return (
          <span className="whitespace-nowrap text-muted-foreground [&_a]:text-primary [&_a]:hover:underline">
            {hasLinks ? renderTextWithLinks(msg) : msg}
          </span>
        )
      },
    }),
    columnHelper.accessor("num_seeds", {
      header: t("trackersTable.seeds"),
      cell: (info) => <span className="tabular-nums">{formatCount(info.getValue())}</span>,
      size: 70,
    }),
    columnHelper.accessor("num_peers", {
      header: t("trackersTable.peers"),
      cell: (info) => <span className="tabular-nums">{formatCount(info.getValue())}</span>,
      size: 70,
    }),
    columnHelper.accessor("num_leeches", {
      header: t("trackersTable.leeches"),
      cell: (info) => <span className="tabular-nums">{formatCount(info.getValue())}</span>,
      size: 80,
    }),
    columnHelper.accessor("num_downloaded", {
      header: t("trackersTable.downloaded"),
      cell: (info) => <span className="tabular-nums">{formatCount(info.getValue())}</span>,
      size: 60,
    }),
    ...(onEditTracker ? [columnHelper.display({
      id: "actions",
      header: () => <span className="sr-only">{t("detailsPanel.actions.rowActions")}</span>,
      cell: (info) => <RowActionsMenu actions={trackerRowActions(info.row.original, onEditTracker, supportsTrackerEditing, t)} />,
      size: 40,
      enableSorting: false,
    })] : []),
  ]), [incognito, onEditTracker, supportsTrackerEditing, t, trackerIcons])

  const data = useMemo(() => trackers || [], [trackers])

  const table = useTable({
    features: sortableDetailsTableFeatures,
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
  })

  const firstLoad = loading && !trackers

  if (!firstLoad && (!trackers || trackers.length === 0)) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        {t("trackersTable.noTrackersFound")}
      </div>
    )
  }

  return (
    <Table stickyHeader containerClassName="h-full scrollbar-thin" className="w-max min-w-full text-xs">
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id} className="hover:bg-transparent">
            {headerGroup.headers.map((header) => (
              <TableHead
                key={header.id}
                className={cn(
                  "h-auto px-3 py-2 text-muted-foreground select-none",
                  header.column.getCanSort() && "cursor-pointer hover:bg-muted/50"
                )}
                style={getColumnStyle(header.column.columnDef.meta, header.column.columnDef.size ? header.getSize() : undefined)}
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
        {firstLoad && <LoadingRows columns={columns.length} />}
        {table.getRowModel().rows.map((row) => {
          const tracker = row.original

          return (
            <TrackerContextMenu
              key={row.id}
              actions={trackerRowActions(tracker, onEditTracker, supportsTrackerEditing, t)}
            >
              <TableRow className="border-border/50 hover:bg-muted/30">
                {row.getAllCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className="px-3 py-2 whitespace-normal"
                    style={getColumnStyle(cell.column.columnDef.meta, cell.column.columnDef.size ? cell.column.getSize() : undefined)}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            </TrackerContextMenu>
          )
        })}
      </TableBody>
    </Table>
  )
})
