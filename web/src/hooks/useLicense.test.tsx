/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { beforeEach, expect, it, vi } from "vitest"

import { useActivateLicense, useDeleteLicense, useHasPremiumAccess } from "@/hooks/useLicense"
import { clearBootCache, readCachedSupporter, saveCachedSupporter } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import { server } from "@/test/msw/server"

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let queryClient: QueryClient
let release = () => {}

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  server.use(
    http.get("*/api/license/licensed", async () => {
      await held
      return HttpResponse.json({ hasPremiumAccess: false, isSupporter: false })
    }),
    http.get("*/api/license/licenses", async () => {
      await held
      return HttpResponse.json([])
    }),
    http.post("*/api/license/activate", () => HttpResponse.json({ valid: true, productName: "premium-access" })),
    http.delete("*/api/license/:key", () => HttpResponse.json({ message: "removed" }))
  )
})

it("shows premium and the new key as soon as the activation answers, before the refetch", async () => {
  queryClient.setQueryData(["licenses"], { hasPremiumAccess: false, isSupporter: false })
  queryClient.setQueryData(["licenses", "all"], [])
  const { result } = renderHook(() => useActivateLicense(), { wrapper })

  await act(() => result.current.mutateAsync("NEW-KEY-0000"))

  expect(queryClient.getQueryData(["licenses"])).toEqual({ hasPremiumAccess: true, isSupporter: false })
  expect(queryClient.getQueryData(["licenses", "all"])).toMatchObject([{ licenseKey: "NEW-KEY-0000", productName: "premium-access", status: "active" }])
  release()
})

it("drops the key and premium as soon as the removal answers, before the refetch", async () => {
  queryClient.setQueryData(["licenses"], { hasPremiumAccess: true, isSupporter: false })
  queryClient.setQueryData(["licenses", "all"], [{ licenseKey: "OLD-KEY-0000", productName: "premium-access", status: "active", createdAt: "2026-01-01T00:00:00Z" }])
  const { result } = renderHook(() => useDeleteLicense(), { wrapper })

  await act(() => result.current.mutateAsync("OLD-KEY-0000"))

  expect(queryClient.getQueryData(["licenses"])).toEqual({ hasPremiumAccess: false, isSupporter: false })
  expect(queryClient.getQueryData(["licenses", "all"])).toEqual([])
  release()
})

it("keeps premium locked when a removal leaves only a key the server no longer counts", async () => {
  queryClient.setQueryData(["licenses"], { hasPremiumAccess: false, isSupporter: false })
  queryClient.setQueryData(["licenses", "all"], [
    { licenseKey: "EXPIRED-0000", productName: "supporter", status: "active", createdAt: "2025-01-01T00:00:00Z" },
    { licenseKey: "OLD-KEY-0000", productName: "premium-access", status: "invalid", createdAt: "2026-01-01T00:00:00Z" },
  ])
  const { result } = renderHook(() => useDeleteLicense(), { wrapper })

  await act(() => result.current.mutateAsync("OLD-KEY-0000"))

  expect(queryClient.getQueryData(["licenses"])).toEqual({ hasPremiumAccess: false, isSupporter: false })
  release()
})

it("does not make an activation a supporter because of a key the server no longer counts", async () => {
  queryClient.setQueryData(["licenses"], { hasPremiumAccess: false, isSupporter: false })
  queryClient.setQueryData(["licenses", "all"], [
    { licenseKey: "EXPIRED-0000", productName: "supporter", status: "active", createdAt: "2025-01-01T00:00:00Z" },
  ])
  const { result } = renderHook(() => useActivateLicense(), { wrapper })

  await act(() => result.current.mutateAsync("NEW-KEY-0000"))

  expect(queryClient.getQueryData(["licenses"])).toEqual({ hasPremiumAccess: true, isSupporter: false })
  release()
})

it("answers supporter from the last visit while the license request is on its way, then from the server", async () => {
  setSignedInHint(true)
  saveCachedSupporter(true)
  const { result } = renderHook(() => useHasPremiumAccess(), { wrapper })

  expect(result.current).toMatchObject({ isSupporter: true, isLoading: true })

  release()
  await waitFor(() => expect(result.current).toMatchObject({ isSupporter: false, isLoading: false }))
  expect(readCachedSupporter()).toBe(false)
  clearBootCache()
  setSignedInHint(false)
})
