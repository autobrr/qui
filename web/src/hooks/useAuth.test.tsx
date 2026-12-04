/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { authUserQuery, isSignedOutError, useAuth } from "./useAuth"

const mocks = vi.hoisted(() => ({
  setup: vi.fn(),
  checkAuth: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock("@/lib/api", () => ({
  api: {
    setup: mocks.setup,
    checkAuth: mocks.checkAuth,
    login: vi.fn(),
    logout: vi.fn(),
  },
}))

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  useNavigate: () => mocks.navigate,
}))

beforeEach(() => {
  mocks.checkAuth.mockRejectedValue(Object.assign(new Error("signed out"), { status: 401 }))
  mocks.setup.mockResolvedValue({ user: { id: 1, username: "owner" } })
})

describe("useAuth setup", () => {
  it("records that setup is no longer required once the first account exists", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(["setup-required"], true)

    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    })

    result.current.setup({ username: "owner", password: "password123" })

    await waitFor(() => expect(result.current.setupSucceeded).toBe(true))
    expect(queryClient.getQueryData(["setup-required"])).toBe(false)
  })
})

describe("auth check", () => {
  it("stops at a 401 or 403, and tries a failed connection again", () => {
    const retry = authUserQuery().retry
    if (typeof retry !== "function") throw new Error("retry is not a function")
    const refused = Object.assign(new Error("Unauthorized"), { status: 401 })
    const restarting = Object.assign(new Error("Bad Gateway"), { status: 502 })

    expect(isSignedOutError(refused)).toBe(true)
    expect(retry(0, refused)).toBe(false)
    expect(retry(0, restarting)).toBe(true)
    expect(retry(0, new TypeError("Failed to fetch"))).toBe(true)
    expect(retry(3, restarting)).toBe(false)
  })

  it("reports an unreachable server, not a sign-out, when the check fails without a 401", async () => {
    mocks.checkAuth.mockRejectedValue(new TypeError("Failed to fetch"))
    const queryClient = new QueryClient()
    queryClient.setQueryDefaults(["auth", "user"], { retryDelay: 0 })

    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    expect(result.current.serverUnreachable).toBe(true)
  })

  it("treats a fresh install that still needs setup as signed out, not as an unreachable server", async () => {
    mocks.checkAuth.mockRejectedValue(Object.assign(new Error("Initial setup required"), { status: 428 }))
    const queryClient = new QueryClient()
    queryClient.setQueryDefaults(["auth", "user"], { retryDelay: 0 })

    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.serverUnreachable).toBe(false)
    expect(mocks.checkAuth).toHaveBeenCalledTimes(1)
  })
})
