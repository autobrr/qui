/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { LoadingNote } from "@/components/ui/loading-note"
import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

export function LoadingTorrents({ spinner = false }: { spinner?: boolean }) {
  const { t } = useTranslation("torrents")
  return (
    <LoadingNote className="inline-flex items-center gap-1">
      {spinner && <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />}
      {t("statusBar.loadingTorrents")}
    </LoadingNote>
  )
}
