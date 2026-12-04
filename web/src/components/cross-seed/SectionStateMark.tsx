/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { SectionState } from "@/components/cross-seed/SectionStatus"
import { Badge } from "@/components/ui/badge"

export function SectionStateMark({ state }: { state: SectionState }) {
  const { t } = useTranslation("crossseed")
  if (state === "running") {
    return (
      <span className="flex items-center">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-info" />
        <span className="sr-only">{t("nav.status.running")}</span>
      </span>
    )
  }
  if (state === "failed") return <Badge variant="destructive" size="sm">{t("nav.status.failed")}</Badge>
  if (state === "on") return <Badge variant="success" size="sm">{t("nav.status.on")}</Badge>
  return <Badge variant="outline" size="sm">{t("nav.status.off")}</Badge>
}
