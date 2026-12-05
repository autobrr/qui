/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TablePlaceholder } from "@/components/kit/Placeholder"
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useIncognitoMode } from "@/lib/incognito"
import { renderTextWithLinks } from "@/lib/linkUtils"
import { copyTextToClipboard, formatCount } from "@/lib/utils"
import type { WebSeed } from "@/types"
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable
} from "@tanstack/react-table"
import { Copy, Search, X } from "lucide-react"
import { memo, useCallback, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ContextMenuActions, RowActionsMenu, type RowAction } from "./RowActions"

interface WebSeedsTableProps {
  webseeds: WebSeed[] | undefined
  loading: boolean
}

const webSeedTableFeatures = tableFeatures({})
const columnHelper = createColumnHelper<typeof webSeedTableFeatures, WebSeed>()

export const WebSeedsTable = memo(function WebSeedsTable({
  webseeds,
  loading,
}: WebSeedsTableProps) {
  const { t } = useTranslation("torrents")
  const [incognitoMode] = useIncognitoMode()
  const [searchQuery, setSearchQuery] = useState("")

  const webSeedActions = useCallback((webseed: WebSeed): RowAction[] => [{
    id: "copy",
    label: t("webSeedsTable.copyUrl"),
    icon: Copy,
    disabled: incognitoMode,
    onSelect: () => {
      if (incognitoMode) return
      copyTextToClipboard(webseed.url)
      toast.success(t("webSeedsTable.toast.urlCopied"))
    },
  }], [incognitoMode, t])

  const columns = useMemo(() => columnHelper.columns([
    columnHelper.accessor("url", {
      header: t("webSeedsTable.url"),
      cell: (info) => {
        const url = info.getValue()
        if (incognitoMode) {
          try {
            const parsed = new URL(url)
            return (
              <span className="font-mono text-xs truncate block">
                {parsed.protocol}//***masked***{parsed.pathname.slice(0, 20)}...
              </span>
            )
          } catch {
            return <span className="font-mono text-xs">***masked***</span>
          }
        }
        return (
          <span className="font-mono text-xs break-all">
            {renderTextWithLinks(url)}
          </span>
        )
      },
    }),
    columnHelper.display({
      id: "actions",
      header: () => <span className="sr-only">{t("detailsPanel.actions.rowActions")}</span>,
      cell: (info) => <RowActionsMenu actions={webSeedActions(info.row.original)} />,
    }),
  ]), [incognitoMode, t, webSeedActions])

  const filteredData = useMemo(() => {
    const data = webseeds || []
    if (!searchQuery) return data
    const query = searchQuery.toLowerCase()
    return data.filter((ws) => ws.url.toLowerCase().includes(query))
  }, [webseeds, searchQuery])

  const table = useTable({
    features: webSeedTableFeatures,
    data: filteredData,
    columns,
  })

  if (loading && !webseeds) {
    return <TablePlaceholder rows={3} columns={2} />
  }

  if (!webseeds || webseeds.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        {t("webSeedsTable.noHttpSources")}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-2 px-3 py-1.5 border-b text-xs min-h-9">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <Input
            type="text"
            placeholder={t("webSeedsTable.searchUrls")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-6 w-40 pl-7 pr-7 text-xs"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <span className="ml-auto text-muted-foreground">
          {searchQuery? t("webSeedsTable.filteredCount", { filtered: formatCount(filteredData.length), total: formatCount(webseeds.length) }): t("webSeedsTable.httpSources", { count: webseeds.length })}
        </span>
      </div>

      <Table stickyHeader containerClassName="flex-1 min-h-0 scrollbar-thin" className="min-w-[300px] text-xs">
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => (
                <TableHead
                  key={header.id}
                  className="h-auto px-2 py-2 text-muted-foreground select-none"
                >
                  {flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <ContextMenu key={row.id}>
              <ContextMenuTrigger asChild>
                <TableRow className="border-border/50 hover:bg-muted/30 cursor-default">
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id} className="px-2 py-1.5 whitespace-normal">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuActions actions={webSeedActions(row.original)} />
              </ContextMenuContent>
            </ContextMenu>
          ))}
        </TableBody>
      </Table>
    </div>
  )
})
