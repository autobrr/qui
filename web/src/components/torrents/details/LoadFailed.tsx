/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { RotateCw } from "lucide-react"
import { useTranslation } from "react-i18next"

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation("torrents")
  return (
    <div role="alert" className="flex h-full min-h-32 flex-col items-center justify-center gap-3 p-4 text-center text-sm">
      <p className="text-destructive">{t("detailsPanel.loadFailed")}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCw />
        {t("detailsPanel.retry")}
      </Button>
    </div>
  )
}
