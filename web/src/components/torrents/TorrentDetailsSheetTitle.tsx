/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { useIncognito } from "@/lib/incognito"
import type { Torrent } from "@/types"
import { useTranslation } from "react-i18next"

export function TorrentDetailsSheetTitle({ torrent }: { torrent: Torrent | null }) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  return (
    <SheetHeader className="sr-only">
      <SheetTitle>
        {torrent ? t("page.torrentDetailsWithName", { name: incognito.torrentName(torrent) }) : t("page.torrentDetails")}
      </SheetTitle>
    </SheetHeader>
  )
}
