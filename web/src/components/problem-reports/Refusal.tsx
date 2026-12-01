/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

import { APIError } from "@/lib/api"
import { cn } from "@/lib/utils"

export function Refusal({ error }: { error: Error }) {
  const { t } = useTranslation("common")
  const { title, body } = refusalMessage(t, error)
  return (
    <div role="alert" className="relative">
      <span className="absolute -left-6 top-1.5 inline-flex h-2 w-2 rounded-full bg-warning ring-3 ring-warning/20" />
      {title && <p className="text-sm font-semibold leading-snug">{title}</p>}
      <p className={cn("text-13 leading-relaxed", title ? "mt-0.5 text-muted-foreground" : "text-foreground")}>{body}</p>
    </div>
  )
}

function refusalMessage(t: TFunction<"common">, error: Error): { title?: string; body: string } {
  const reason = error instanceof APIError ? error.message : undefined
  switch (reason) {
    case "anonymous_full":
      return { title: t("problemReports.errors.anonymousFull.title"), body: t("problemReports.errors.anonymousFull.body") }
    case "sign_in_required":
      return { body: t("problemReports.errors.signInRequired") }
    case "account_limit":
      return { body: t("problemReports.errors.accountLimit") }
    case "rate_limited":
      return { body: t("problemReports.errors.rateLimited") }
    case "reporter_full":
      return { body: t("problemReports.errors.reporterFull") }
    case "too_large":
      return { body: t("problemReports.errors.tooLarge") }
    case "token_rejected":
      return { body: t("problemReports.errors.tokenRejected") }
    case "unavailable":
      return { body: t("problemReports.errors.unavailable") }
    case "secret_found":
      return { body: t("problemReports.errors.secretFound") }
    default:
      return { body: t("problemReports.errors.sendFailed", { message: error.message }) }
  }
}
