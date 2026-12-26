/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { readPairingRequest, storePairingRequest } from "@/lib/pairing"
import { routeTree } from "@/routeTree.gen"
import { server } from "@/test/msw/server"

const STATE = "c3RhdGUtc3RhdGUtc3RhdGUtc3RhdGUtc3RhdGUtMTI"
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
const CODE = "Y29kZS1jb2RlLWNvZGUtY29kZS1jb2RlLWNvZGUtMTI"
const ADDRESS = `/pair?state=${STATE}&code_challenge=${CHALLENGE}`
const LAZY_PAGE = { timeout: 10_000 }

class StubIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let assign: ReturnType<typeof vi.fn>
let approvals: unknown[]
let user: { username: string; auth_method: string } | null

beforeEach(() => {
  sessionStorage.clear()
  assign = vi.fn()
  approvals = []
  user = { username: "alice", auth_method: "password" }
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver)
  vi.stubGlobal("scrollTo", () => undefined)
  vi.stubGlobal("location", Object.assign(document.createElement("a"), { href: "/pair", assign }))
  server.use(
    http.get("*/api/auth/me", () => user ? HttpResponse.json(user) : HttpResponse.text("Unauthorized\n", { status: 403 })),
    http.get("*/api/auth/check-setup", () => HttpResponse.json({ setupRequired: false })),
    http.get("*/api/auth/oidc/config", () => HttpResponse.json({ error: "not found" }, { status: 404 })),
    http.post("*/api/auth/login", () => {
      user = { username: "alice", auth_method: "password" }
      return HttpResponse.json({ user })
    }),
    http.post("*/api/auth/pair/approve", async ({ request }) => {
      approvals.push(await request.json())
      return HttpResponse.json({ code: CODE })
    })
  )
})

function open(address: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [address] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

const connectButton = () => screen.findByRole("button", { name: "Connect iPhone" }, LAZY_PAGE)

async function signIn() {
  fireEvent.change(await screen.findByLabelText("Username", undefined, LAZY_PAGE), { target: { value: "alice" } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password1234" } })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
}

describe("Pair", () => {
  it.each([
    { manage: false, name: "view access unless the user allows more" },
    { manage: true, name: "torrent management when the user allows it" },
  ])("asks for $name", async ({ manage }) => {
    open(ADDRESS)
    const connect = await connectButton()
    expect(approvals).toEqual([])
    if (manage) fireEvent.click(screen.getByRole("switch", { name: "Allow torrent management" }))
    fireEvent.click(connect)

    await waitFor(() => expect(assign.mock.calls).toEqual([[`quinative://pair/callback?code=${CODE}&state=${STATE}`]]))
    expect(approvals).toEqual([{ codeChallenge: CHALLENGE, manageTorrents: manage }])
    expect(readPairingRequest()).toBeNull()
    expect(await screen.findByText("Go back to qui on your iPhone.")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("returns a refusal and approves nothing on Cancel", async () => {
    open(ADDRESS)
    await connectButton()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    expect(assign.mock.calls).toEqual([[`quinative://pair/callback?error=access_denied&state=${STATE}`]])
    expect(approvals).toEqual([])
  })

  it("lets the user try again after a failed approval", async () => {
    server.use(http.post("*/api/auth/pair/approve", () => HttpResponse.json({ error: "busy" }, { status: 429 }), { once: true }))
    open(ADDRESS)
    fireEvent.click(await connectButton())

    expect(await screen.findByText("Couldn't connect. Try again.")).toBeTruthy()
    expect(assign).not.toHaveBeenCalled()
    fireEvent.click(await connectButton())
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
  })

  it("returns to the approval after a password login", async () => {
    user = null
    const router = open(ADDRESS)
    await signIn()

    expect(await connectButton()).toBeTruthy()
    expect(router.state.location.search).toEqual({ state: STATE, code_challenge: CHALLENGE })
    expect(approvals).toEqual([])
    expect(readPairingRequest()).toBeNull()
  })

  it("asks for fresh approval after the session expires during pairing", async () => {
    server.use(http.post("*/api/auth/pair/approve", () => {
      user = null
      return HttpResponse.text("Unauthorized\n", { status: 403 })
    }, { once: true }))
    open(ADDRESS)
    const connect = await connectButton()
    fireEvent.click(screen.getByRole("switch", { name: "Allow torrent management" }))
    fireEvent.click(connect)

    await waitFor(() => expect(window.location.href).toMatch(/\/login$/))
    expect(readPairingRequest()).toEqual({ state: STATE, code_challenge: CHALLENGE })
    cleanup()
    open("/login")
    await signIn()
    const confirm = await connectButton()
    expect(assign).not.toHaveBeenCalled()
    expect(approvals).toEqual([])
    fireEvent.click(confirm)
    await waitFor(() => expect(assign.mock.calls).toEqual([[`quinative://pair/callback?code=${CODE}&state=${STATE}`]]))
    expect(approvals).toEqual([{ codeChallenge: CHALLENGE, manageTorrents: false }])
    expect(readPairingRequest()).toBeNull()
  })

  it("forgets a failed approval when the user cancels", async () => {
    server.use(http.post("*/api/auth/pair/approve", () => HttpResponse.json({ error: "busy" }, { status: 429 })))
    open(ADDRESS)
    fireEvent.click(await connectButton())
    await screen.findByText("Couldn't connect. Try again.")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(assign.mock.calls).toEqual([[`quinative://pair/callback?error=access_denied&state=${STATE}`]])
    expect(readPairingRequest()).toBeNull()
  })

  it("returns to the approval when the OIDC callback opens the dashboard", async () => {
    storePairingRequest({ state: STATE, code_challenge: CHALLENGE })
    const router = open("/dashboard")

    expect(await connectButton()).toBeTruthy()
    expect(router.state.location.pathname).toBe("/pair")
    expect(readPairingRequest()).toBeNull()
  })

  it("offers no approval when sign-in is turned off", async () => {
    user = { username: "admin", auth_method: "none" }
    open(ADDRESS)

    expect(await screen.findByText(/^Sign-in is turned off on this server\./, undefined, LAZY_PAGE)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Connect iPhone" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(assign.mock.calls).toEqual([[`quinative://pair/callback?error=access_denied&state=${STATE}`]])
  })

  it.each([
    ["no values", "/pair"],
    ["a short state", `/pair?state=abc&code_challenge=${CHALLENGE}`],
    ["a padded challenge", `/pair?state=${STATE}&code_challenge=${CHALLENGE}%3D`],
    ["a challenge with unused bits set", `/pair?state=${STATE}&code_challenge=${CHALLENGE.slice(0, -1)}N`],
    ["a repeated state", `${ADDRESS}&state=${STATE}`],
  ])("refuses a link with %s", async (_, address) => {
    open(address)

    expect(await screen.findByText(/^This link is not valid\./, undefined, LAZY_PAGE)).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
    expect(readPairingRequest()).toBeNull()
  })
})
