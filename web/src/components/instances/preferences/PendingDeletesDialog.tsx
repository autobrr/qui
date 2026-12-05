/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { useIncognito } from "@/lib/incognito"
import { formatCount } from "@/lib/utils"
import type { PendingDeleteTorrent } from "@/types"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

const PAGE_SIZE = 200

interface PendingDeletesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  ruleName: string
  torrents: PendingDeleteTorrent[]
}

function PendingDeleteWhen({ torrent }: { torrent: PendingDeleteTorrent }) {
  const { t } = useTranslation("instances")
  const { formatTimestamp } = useDateTimeFormatters()

  if (torrent.deletesAt * 1000 > Date.now()) {
    return <span className="text-xs text-muted-foreground whitespace-nowrap">{t("preferences.workflowPreview.waitsUntil", { time: formatTimestamp(torrent.deletesAt) })}</span>
  }
  if (torrent.awaitsTracker) {
    return <span className="text-xs text-muted-foreground whitespace-nowrap">{t("preferences.workflowPreview.waitsForTracker")}</span>
  }
  return <span className="text-xs text-destructive whitespace-nowrap">{t("preferences.pendingDeletes.nextRun")}</span>
}

export function PendingDeletesDialog({ open, onOpenChange, ruleName, torrents }: PendingDeletesDialogProps) {
  const { t } = useTranslation("instances")
  const { formatTimestamp } = useDateTimeFormatters()
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: trackerIcons } = useTrackerIcons()
  const [limit, setLimit] = useState(PAGE_SIZE)
  const incognito = useIncognito()
  const displayNames = useMemo(() => {
    const byDomain = new Map<string, string>()
    for (const customization of trackerCustomizations ?? []) {
      for (const domain of customization.domains) {
        byDomain.set(domain.toLowerCase(), customization.displayName)
      }
    }
    return byDomain
  }, [trackerCustomizations])
  const shown = torrents.slice(0, limit)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t("preferences.pendingDeletes.title", { name: ruleName })}</DialogTitle>
          <DialogDescription>{t("preferences.pendingDeletes.description")}</DialogDescription>
        </DialogHeader>

        {torrents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("preferences.pendingDeletes.empty")}</p>
        ) : (
          <div className="flex-1 min-h-0 overflow-hidden border rounded-lg">
            <Table stickyHeader containerClassName="max-h-[60vh]">
              <TableHeader className="bg-muted">
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("preferences.workflowPreview.tracker")}</TableHead>
                  <TableHead>{t("preferences.workflowPreview.name")}</TableHead>
                  <TableHead>{t("preferences.pendingDeletes.message")}</TableHead>
                  <TableHead>{t("preferences.pendingDeletes.unregisteredSince")}</TableHead>
                  <TableHead>{t("preferences.workflowPreview.deletes")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((torrent) => {
                  const tracker = incognito.tracker(torrent.tracker)
                  const name = incognito.torrentName(torrent)
                  const displayName = incognito.on ? undefined : displayNames.get(tracker.toLowerCase())
                  return (
                    <TableRow key={torrent.hash} className="hover:bg-muted/30">
                      <TableCell>
                        {tracker ? (
                          <div className="flex items-center gap-1.5">
                            <TrackerIconImage tracker={tracker} trackerIcons={trackerIcons} />
                            <TruncatedText className="max-w-[120px]" tooltipContent={displayName ? tracker : undefined}>
                              {displayName ?? tracker}
                            </TruncatedText>
                          </div>
                        ) : <span className="text-muted-foreground">-</span>}
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        {name ? (
                          <TruncatedText className="block">{name}</TruncatedText>
                        ) : (
                          <TruncatedText className="block font-mono text-xs text-muted-foreground">{incognito.hash(torrent.hash)}</TruncatedText>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <TruncatedText className="block text-muted-foreground">{incognito.trackerMessage(torrent.message) || "-"}</TruncatedText>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{formatTimestamp(torrent.unregisteredSince)}</TableCell>
                      <TableCell><PendingDeleteWhen torrent={torrent} /></TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            {torrents.length > shown.length && (
              <div className="flex items-center justify-between gap-3 p-2 text-xs text-muted-foreground border-t bg-muted/30">
                <span>{t("preferences.workflowPreview.andMoreTorrents", { count: torrents.length - shown.length, total: formatCount(torrents.length - shown.length) })}</span>
                <Button size="sm" variant="secondary" onClick={() => setLimit(limit + PAGE_SIZE)}>
                  {t("preferences.workflowPreview.loadMore")}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
