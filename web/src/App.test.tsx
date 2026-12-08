/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient } from "@tanstack/react-query"
import { useQueryClient } from "@tanstack/react-query"
import { render } from "@testing-library/react"
import type { ReactNode } from "react"
import { expect, it, vi } from "vitest"

import { queryClient } from "@/lib/query-client"
import App from "./App"

const seen = vi.hoisted(() => {
  const probe: { client?: QueryClient } = {}
  return probe
})

function ClientProbe() {
  seen.client = useQueryClient()
  return null
}

vi.mock("./router", () => ({ router: { subscribe: () => () => {} } }))
vi.mock("@tanstack/react-router", () => ({ RouterProvider: ClientProbe }))
vi.mock("@/contexts/SyncStreamContext", () => ({ SyncStreamProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/components/themes/BuiltinThemesLoader", () => ({ BuiltinThemesLoader: () => null }))
vi.mock("@/components/torrents/DiscScanToasts", () => ({ DiscScanToasts: () => null }))
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null, aboveBottomBar: "above-bottom-bar" }))
vi.mock("@/hooks/useDynamicFavicon", () => ({ useDynamicFavicon: () => {} }))

it("gives the pages the query client that the warm and prefetch helpers fill", () => {
  render(<App />)

  expect(seen.client).toBe(queryClient)
})
