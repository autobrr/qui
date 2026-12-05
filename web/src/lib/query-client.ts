/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient } from "@tanstack/react-query"

export const authUserQueryKey = ["auth", "user"] as const

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 1000,
      refetchOnWindowFocus: false,
    },
  },
})

export const WARM_STALE_MS = 30_000

export interface RouterContext {
  queryClient: QueryClient
}

export function warmWhenSignedIn(client: QueryClient, warm: (client: QueryClient) => void): void {
  if (client.getQueryData(authUserQueryKey)) warm(client)
}
