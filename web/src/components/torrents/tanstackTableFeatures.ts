/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  columnFilteringFeature,
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_arrIncludes,
  filterFn_equals,
  filterFn_inDateRange,
  filterFn_inNumberRange,
  filterFn_includesString,
  filterFn_weakEquals,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_text,
  tableFeatures,
  type Column,
  type ColumnDef,
  type Header,
  type Row,
  type Table
} from "@tanstack/react-table"
import type { Torrent } from "@/types"
import type { ReactNode } from "react"

const sortFns = {
  alphanumeric: sortFn_alphanumeric,
  text: sortFn_text,
}

export const sortableDetailsTableFeatures = tableFeatures({
  columnSizingFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
})

export const torrentTableFeatures = tableFeatures({
  columnFilteringFeature,
  columnOrderingFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnVisibilityFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: {
    arrIncludes: filterFn_arrIncludes,
    equals: filterFn_equals,
    inDateRange: filterFn_inDateRange,
    inNumberRange: filterFn_inNumberRange,
    includesString: filterFn_includesString,
    weakEquals: filterFn_weakEquals,
  },
  sortFns,
})

export type TorrentTableFeatures = typeof torrentTableFeatures
export type TorrentTable = Table<TorrentTableFeatures, Torrent>
export type TorrentRow = Row<TorrentTableFeatures, Torrent>
export type TorrentTableColumn = Column<TorrentTableFeatures, Torrent, unknown>
export type TorrentCellRenderer = (torrent: Torrent, rowId: string, rowTorrent?: Torrent) => ReactNode
export type TorrentTableColumnDef = ColumnDef<TorrentTableFeatures, Torrent, unknown> & {
  renderTorrentCell?: TorrentCellRenderer
}
export type TorrentTableHeader = Header<TorrentTableFeatures, Torrent, unknown>
