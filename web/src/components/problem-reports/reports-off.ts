/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient } from "@tanstack/react-query"

import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { APIError } from "@/lib/api"

export function isReportsOff(error: unknown): error is APIError {
  return error instanceof APIError && error.message === "reports_off"
}

export function refreshWhenReportsOff(queryClient: QueryClient, error: unknown) {
  if (isReportsOff(error)) void queryClient.invalidateQueries({ queryKey: applicationInfoQuery.queryKey, exact: true })
}
