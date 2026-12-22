/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIsMutating, useQuery } from "@tanstack/react-query"

import { isNotSent, type ProblemReportDraft } from "@/components/problem-reports/draft"
import { api } from "@/lib/api"

export const SENT_REPORTS_KEY = ["problem-reports", "sent"]
export const STORED_SENT_REPORTS_KEY = [...SENT_REPORTS_KEY, "stored"]
export const SEND_REPORT_KEY = ["problem-reports", "send"]

export function useSentReports(enabled = true) {
  return useQuery({
    queryKey: SENT_REPORTS_KEY,
    queryFn: () => api.getSentProblemReports(),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnReconnect: false,
    retry: false,
  })
}

export function brrbinReportURL(brrbinUrl: string, id: string): string {
  return `${brrbinUrl}/r/${encodeURIComponent(id)}`
}

export function brrbinPrivacyURL(brrbinUrl: string): string {
  return `${brrbinUrl}/privacy`
}

export function useNotSent(draft: ProblemReportDraft): boolean {
  const sending = useIsMutating({ mutationKey: SEND_REPORT_KEY }) > 0
  return !sending && isNotSent(draft)
}
