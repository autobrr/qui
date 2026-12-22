/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { server } from "@/test/msw/server"
import type { AddTorrentDropPayload } from "@/components/torrents/AddTorrentDialog"
import type { LaunchQueueEvent } from "@/lib/launch-queue"

const MAGNET = "magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01"

const mocks = vi.hoisted(() => {
  const search: { magnet?: string; expectingFiles?: string; instance?: number } = {}
  const launchEvents: LaunchQueueEvent[] = []
  return {
    translation: { t: (key: string) => key },
    navigate: vi.fn(),
    search,
    auth: { isAuthenticated: true, isLoading: false },
    launchEvents,
  }
})

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  createFileRoute: () => (options: object) => ({ options, useSearch: () => mocks.search }),
  useNavigate: () => mocks.navigate,
  Navigate: () => null,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => mocks.auth,
}))

vi.mock("@/lib/launch-queue", () => ({
  consumeLaunchQueueEvent: () => mocks.launchEvents.shift() ?? null,
  subscribeLaunchQueueEvents: () => () => {},
}))

vi.mock("@/components/torrents/AddTorrentDialog", () => ({
  AddTorrentDialog: ({ instanceId, dropPayload, onDropPayloadConsumed }: { instanceId: number; dropPayload: AddTorrentDropPayload | null; onDropPayloadConsumed: () => void }) => {
    const [firstPayload] = useState(dropPayload)
    useEffect(() => {
      if (dropPayload) onDropPayloadConsumed()
    }, [dropPayload, onDropPayloadConsumed])
    return (
      <>
        <p>{firstPayload?.type === "url" ? firstPayload.urls.join(" ") : "empty form"}</p>
        <p>{`adds to instance ${instanceId}`}</p>
      </>
    )
  },
}))

import { Route } from "./add"

const LAZY_PAGE_FIRST_RENDER = { timeout: 3000 }

const disabled = {
  id: 1,
  name: "Seedbox",
  host: "http://localhost:8080",
  username: "",
  tlsSkipVerify: false,
  hasLocalFilesystemAccess: false,
  useHardlinks: false,
  isActive: false,
  sortOrder: 0,
  connected: false,
  hasDecryptionError: false,
}

function renderAdd() {
  const Component = Route.options.component
  if (!Component) throw new Error("the add route has no component")
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const page = () => (
    <QueryClientProvider client={queryClient}>
      <Component />
    </QueryClientProvider>
  )
  const view = render(page())
  return { rerender: () => view.rerender(page()) }
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  mocks.search = { magnet: MAGNET }
  mocks.auth = { isAuthenticated: true, isLoading: false }
  mocks.launchEvents.length = 0
})

describe("the add route", () => {
  it("keeps the link when the first Enable fails and a second one succeeds", async () => {
    let statusCalls = 0
    let stored = disabled
    let answerFirstSave = () => {}
    const firstSaveAnswered = new Promise<void>((resolve) => {
      answerFirstSave = resolve
    })
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([stored])),
      http.put("*/api/instances/1/status", async () => {
        statusCalls += 1
        if (statusCalls === 1) {
          await firstSaveAnswered
          return HttpResponse.json({ error: "save failed" }, { status: 500 })
        }
        stored = { ...disabled, isActive: true, connected: true }
        return HttpResponse.json(stored)
      }),
      http.post("*/api/instances/1/test", () => HttpResponse.json({ connected: true, message: "" }))
    )

    renderAdd()

    const enable = () => screen.queryByRole("button", { name: "torrents:routes.instanceTorrents.enableInstance" })
    const firstEnable = await screen.findByRole("button", { name: "torrents:routes.instanceTorrents.enableInstance" }, LAZY_PAGE_FIRST_RENDER)
    fireEvent.click(firstEnable)
    await vi.waitFor(() => expect(statusCalls).toBe(1))
    answerFirstSave()
    await vi.waitFor(() => expect(enable()).not.toBeNull())

    const secondEnable = enable()
    if (!secondEnable) throw new Error("the Enable button did not come back")
    fireEvent.click(secondEnable)

    expect(await screen.findByText(MAGNET)).toBeTruthy()
  })

  it.each([
    { enabled: 2, name: "another instance" },
    { enabled: 1, name: "the instance of the link" },
  ])("adds to the instance that the user enables when that is $name", async ({ enabled }) => {
    let stored = [disabled, { ...disabled, id: 2, name: "Homebox" }]
    mocks.search = { magnet: MAGNET, instance: 1 }
    server.use(
      http.get("*/api/instances", () => HttpResponse.json(stored)),
      http.put("*/api/instances/:id/status", ({ params }) => {
        stored = stored.map((instance) => String(instance.id) === params.id ? { ...instance, isActive: true, connected: true } : instance)
        return HttpResponse.json(stored.find((instance) => String(instance.id) === params.id))
      }),
      http.post("*/api/instances/:id/test", () => HttpResponse.json({ connected: true, message: "" }))
    )

    renderAdd()

    const enableButtons = await screen.findAllByRole("button", { name: "torrents:routes.instanceTorrents.enableInstance" }, LAZY_PAGE_FIRST_RENDER)
    fireEvent.click(enableButtons[enabled - 1])

    expect(await screen.findByText(MAGNET)).toBeTruthy()
    expect(screen.getByText(`adds to instance ${enabled}`)).toBeTruthy()
  })

  it("opens the waiting link after a sign-in check that outlasts the wait for it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    mocks.search = { expectingFiles: "true" }
    mocks.auth = { isAuthenticated: false, isLoading: true }
    mocks.launchEvents.push({ kind: "payload", payload: { type: "url", urls: [MAGNET] } })
    server.use(http.get("*/api/instances", () => HttpResponse.json([{ ...disabled, isActive: true, connected: true }])))

    const { rerender } = renderAdd()
    act(() => {
      vi.advanceTimersByTime(2500)
    })

    expect(mocks.navigate).not.toHaveBeenCalled()

    vi.useRealTimers()
    mocks.auth = { isAuthenticated: true, isLoading: false }
    rerender()

    expect(await screen.findByText(MAGNET)).toBeTruthy()
  })
})
