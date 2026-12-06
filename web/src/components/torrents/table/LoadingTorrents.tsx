/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useLoadingAge } from "@/lib/loading-handoff"
import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

export function LoadingTorrents({ spinner = false }: { spinner?: boolean }) {
  const { t } = useTranslation("torrents")
  return (
    <span className="inline-flex items-center gap-1 animate-appear" style={useLoadingAge()}>
      {spinner && <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />}
      {t("statusBar.loadingTorrents")}
    </span>
  )
}
