/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TransferList, TransferRow } from "@/lib/transfers-api"
import type { QueryClient } from "@tanstack/react-query"

export function cachedTransferRow(queryClient: QueryClient, id: number | null): TransferRow | undefined {
  if (id === null) return undefined
  for (const [, list] of queryClient.getQueriesData<TransferList>({ queryKey: ["transfers", "list"] })) {
    const row = list?.rows.find(candidate => candidate.id === id)
    if (row) return row
  }
  return undefined
}
