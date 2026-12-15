/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Link } from "@tanstack/react-router"
import type { TFunction } from "i18next"
import { Trans, useTranslation } from "react-i18next"

import { closeProblemReport } from "@/components/problem-reports/open"
import { APIError } from "@/lib/api"

export function Refusal({ error }: { error: Error }) {
  const { t } = useTranslation("common")
  const { title, body } = refusalMessage(t, error)
  return (
    <>
      {title && <strong className="block">{title}</strong>}
      <span>{body}</span>
    </>
  )
}

export function ReportsOffNotice() {
  return (
    <Trans
      i18nKey="problemReports.errors.reportsOff"
      ns="common"
      components={{
        settings: <Link to="/settings" search={{ tab: "application" }} onClick={closeProblemReport} className="font-medium underline underline-offset-2" />,
      }}
    />
  )
}

function refusalMessage(t: TFunction<"common">, error: Error): { title?: string; body: ReactNode } {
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
