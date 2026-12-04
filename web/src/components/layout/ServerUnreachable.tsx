/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { CloudOff, RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"

export function ServerUnreachable({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  const { t } = useTranslation("common")

  return (
    <div role="alert" className="flex h-[calc(100dvh-var(--app-inset-top))] items-center justify-center bg-background px-4">
      <div className="max-w-md space-y-4 text-center">
        <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-muted">
          <CloudOff className="size-7 text-muted-foreground" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold">{t("auth.unreachableTitle")}</h1>
          <p className="text-muted-foreground">{t("auth.unreachableDescription")}</p>
        </div>
        <Button onClick={onRetry} pending={retrying}>
          <RefreshCw aria-hidden="true" />
          {retrying ? t("auth.retrying") : t("auth.retry")}
        </Button>
      </div>
    </div>
  )
}
