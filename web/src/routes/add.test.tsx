/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { server } from "@/test/msw/server"
import type { AddTorrentDropPayload } from "@/components/torrents/AddTorrentDialog"

const MAGNET = "magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01"

const mocks = vi.hoisted(() => ({
  translation: { t: (key: string) => key },
  navigate: vi.fn(),
  search: { magnet: "magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01" },
  auth: { isAuthenticated: true, isLoading: false },
}))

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

vi.mock("@/components/torrents/AddTorrentDialog", () => ({
  AddTorrentDialog: ({ dropPayload, onDropPayloadConsumed }: { dropPayload: AddTorrentDropPayload | null; onDropPayloadConsumed: () => void }) => {
    const [firstPayload] = useState(dropPayload)
    useEffect(() => {
      if (dropPayload) onDropPayloadConsumed()
    }, [dropPayload, onDropPayloadConsumed])
    return <p>{firstPayload?.type === "url" ? firstPayload.urls.join(" ") : "empty form"}</p>
  },
}))

import { Route } from "./add"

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
  render(
    <QueryClientProvider client={queryClient}>
      <Component />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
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
    const firstEnable = await screen.findByRole("button", { name: "torrents:routes.instanceTorrents.enableInstance" })
    fireEvent.click(firstEnable)
    await vi.waitFor(() => expect(statusCalls).toBe(1))
    answerFirstSave()
    await vi.waitFor(() => expect(enable()).not.toBeNull())

    const secondEnable = enable()
    if (!secondEnable) throw new Error("the Enable button did not come back")
    fireEvent.click(secondEnable)

    expect(await screen.findByText(MAGNET)).toBeTruthy()
  })
})
