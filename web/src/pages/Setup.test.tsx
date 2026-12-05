/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { server } from "@/test/msw/server"
import { Setup } from "./Setup"

const mocks = vi.hoisted(() => ({
  translation: { t: (key: string) => key },
  navigate: vi.fn(),
  auth: {
    setup: () => undefined,
    isSettingUp: false,
    setupSucceeded: false,
    setupError: null,
  },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => mocks.auth,
}))

class StubIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let queryClient: QueryClient

function renderSetup() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <Setup />
    </QueryClientProvider>
  )
}

const createAccount = () => screen.queryByRole("button", { name: "setup.createAccount" })

function answerCheck(setupRequired: boolean) {
  server.use(http.get("*/api/auth/check-setup", () => HttpResponse.json({ setupRequired })))
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver)
  mocks.auth.setupSucceeded = false
})

describe("Setup", () => {
  it("sends a signed-out visitor of a configured install to the login page", async () => {
    answerCheck(false)

    renderSetup()

    await vi.waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: "/login" }))
    expect(createAccount()).toBeNull()
  })

  it("shows the account form on a fresh install", async () => {
    answerCheck(true)

    renderSetup()

    expect(await screen.findByRole("button", { name: "setup.createAccount" })).toBeTruthy()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("shows an error instead of the account form when the check fails, and the form after a retry", async () => {
    let attempts = 0
    server.use(http.get("*/api/auth/check-setup", () => {
      attempts += 1
      return attempts === 1
        ? HttpResponse.json({ error: "Failed to check setup status" }, { status: 500 })
        : HttpResponse.json({ setupRequired: true })
    }))

    renderSetup()

    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.getByText("Failed to check setup status")).toBeTruthy()
    expect(createAccount()).toBeNull()
    expect(mocks.navigate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "kit.retry" }))

    expect(await screen.findByRole("button", { name: "setup.createAccount" })).toBeTruthy()
  })

  it("leaves the navigation to the setup request once the first account exists", async () => {
    answerCheck(false)
    mocks.auth.setupSucceeded = true

    renderSetup()

    await vi.waitFor(() => expect(queryClient.getQueryData(["setup-required"])).toBe(false))
    await act(async () => {})
    expect(mocks.navigate).not.toHaveBeenCalled()
  })
})
