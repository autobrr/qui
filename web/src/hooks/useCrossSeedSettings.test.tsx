/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { expect, it } from "vitest"

import { useAggregatedInstanceMetadata } from "@/hooks/useCrossSeedSettings"
import { server } from "@/test/msw/server"

it("names an instance that stopped answering, and keeps the categories it gave before", async () => {
  let tvAnswers = true
  server.use(
    http.get("*/api/instances/:id/categories", ({ params: { id } }) => {
      if (id === "2" && !tvAnswers) return HttpResponse.json({ error: "offline" }, { status: 500 })
      const name = id === "2" ? "shows" : "films"
      return HttpResponse.json({ [name]: { name, savePath: "" } })
    }),
    http.get("*/api/instances/:id/tags", () => HttpResponse.json([]))
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useAggregatedInstanceMetadata([1, 2]), { wrapper })
  await waitFor(() => expect(Object.keys(result.current.data?.categories ?? {})).toEqual(["films", "shows"]))
  expect(result.current.failedInstanceIds).toEqual([])

  tvAnswers = false
  await act(() => client.refetchQueries())
  await waitFor(() => expect(result.current.failedInstanceIds).toEqual([2]))
  expect(Object.keys(result.current.data?.categories ?? {})).toEqual(["films", "shows"])
})
