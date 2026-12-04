/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { server } from "@/test/msw/server"
import { Login } from "./Login"

const mocks = vi.hoisted(() => ({
  translation: { t: (key: string) => key },
  navigate: vi.fn(),
  auth: {
    login: () => undefined,
    isLoggingIn: false,
    loginError: null,
    setIsAuthenticated: () => undefined,
    isAuthenticated: false,
    isLoading: false,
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

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver)
  server.use(
    http.get("*/api/auth/check-setup", () => HttpResponse.json({ setupRequired: false })),
    http.get("*/api/auth/oidc/config", () => HttpResponse.json({
      enabled: false,
      authorizationUrl: "",
      disableBuiltInLogin: false,
      issuerUrl: "",
    }))
  )
})

function renderLogin(address: string) {
  window.history.replaceState({}, "", address)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <Login />
    </QueryClientProvider>
  )
}

describe("Login", () => {
  it("says it signs you in while a callback with a code and a state is checked", async () => {
    server.use(http.get("*/api/auth/validate", () => new Promise<never>(() => undefined)))

    renderLogin("/login?code=abc&state=def")

    expect(await screen.findByText("login.signingIn")).toBeTruthy()
    expect(screen.queryByLabelText("login.usernameLabel")).toBeNull()
  })

  it.each([
    ["an empty code", "/login?code=&state=abc"],
    ["an empty state", "/login?code=abc&state="],
  ])("shows the sign-in form for a callback address with %s", async (_, address) => {
    renderLogin(address)

    expect(await screen.findByLabelText("login.usernameLabel")).toBeTruthy()
    expect(screen.queryByText("login.signingIn")).toBeNull()
  })
})
