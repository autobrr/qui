/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { LoadingNote } from "@/components/ui/loading-note"
import { cn } from "@/lib/utils"

export function CopyGroupingNote({ className, dim = false }: { className?: string; dim?: boolean }) {
  const { t } = useTranslation("torrents")
  return (
    <LoadingNote className={className}>
      <span className={cn("flex items-center gap-1", dim && "opacity-70")}>
        <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
        {t("copyGroups.grouping")}
      </span>
    </LoadingNote>
  )
}
