/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useAuth } from "./useAuth"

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
  mocks.checkAuth.mockRejectedValue(new Error("signed out"))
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
