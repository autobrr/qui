/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ChangeEvent, ReactNode } from "react"
import { beforeEach, expect, it, vi } from "vitest"

import { UpdateChannelSettings } from "@/components/settings/UpdateChannelSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { api } from "@/lib/api"
import { server } from "@/test/msw/server"
import type { UpdateChannel } from "@/types"

vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, disabled, children }: { value: string; onValueChange: (value: string) => void; disabled?: boolean; children: ReactNode }) => (
    <select aria-label="Update channel" value={value} disabled={disabled} onChange={(e: ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value)}>
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null,
  SelectValue: () => null,
}))

let channel: UpdateChannel
let buildChannel: UpdateChannel
let saved: unknown[]
let latestRequests: number

function LatestVersion() {
  const query = useQuery({ queryKey: ["latest-version", "update-check"], queryFn: () => api.getUpdateCheck() })
  return <p>{query.data?.tag_name ?? "no update"}</p>
}

function RunningNotes() {
  const query = useQuery({ queryKey: ["whats-new"], queryFn: () => api.getWhatsNew() })
  return <p>{query.data ? `notes ${query.data.tag_name}` : "no notes"}</p>
}

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <UpdateChannelSettings />
        <LatestVersion />
        <RunningNotes />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  channel = "stable"
  buildChannel = "stable"
  saved = []
  latestRequests = 0
  server.use(
    http.get("*/api/update-channel", () => HttpResponse.json({ channel, buildChannel })),
    http.put("*/api/update-channel", async ({ request }) => {
      const body = await request.json()
      saved.push(body)
      channel = channel === "stable" ? "nightly" : "stable"
      return HttpResponse.json({ channel, buildChannel })
    }),
    http.get("*/api/version/latest", () => {
      latestRequests++
      return channel === "nightly"
        ? HttpResponse.json({ tag_name: "v1.38.0-nightly.20261201", html_url: "https://example.invalid", published_at: "2026-12-01T02:40:00Z", body: "" })
        : new HttpResponse(null, { status: 204 })
    }),
    http.get("*/api/version/whats-new", () => new HttpResponse(null, { status: 204 }))
  )
})

it("asks before it switches from Stable to Nightly, and keeps Stable and saves nothing on Cancel", async () => {
  renderSettings()
  const select = await screen.findByLabelText("Update channel")
  await screen.findByText("no update")

  fireEvent.change(select, { target: { value: "nightly" } })

  const dialog = await screen.findByRole("alertdialog")
  expect(within(dialog).getByText("Switch to Nightly?")).toBeTruthy()
  expect(within(dialog).getByText(/back up the qui config folder first/)).toBeTruthy()
  expect(screen.getByLabelText<HTMLSelectElement>("Update channel").value).toBe("stable")

  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(saved).toEqual([])
  expect(latestRequests).toBe(1)
  expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("stable")
})

it("saves Nightly on confirm and shows its update, and goes back to Stable without a question", async () => {
  renderSettings()
  const select = await screen.findByLabelText("Update channel")
  await screen.findByText("no update")
  expect(screen.queryByText(/This nightly build stays installed/)).toBeNull()

  fireEvent.change(select, { target: { value: "nightly" } })
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Switch to Nightly" }))

  expect(await screen.findByText("v1.38.0-nightly.20261201")).toBeTruthy()
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(saved).toEqual([{ channel: "nightly" }])
  expect(latestRequests).toBe(2)
  expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("nightly")

  fireEvent.change(select, { target: { value: "stable" } })

  expect(await screen.findByText("no update")).toBeTruthy()
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(saved).toEqual([{ channel: "nightly" }, { channel: "stable" }])
})

it("drops the update of the old channel when the check of the new channel fails", async () => {
  channel = "nightly"
  server.use(
    http.get("*/api/version/latest", () => {
      latestRequests++
      return channel === "nightly"
        ? HttpResponse.json({ tag_name: "v1.38.0-nightly.20261201", html_url: "https://example.invalid", published_at: "2026-12-01T02:40:00Z", body: "" })
        : HttpResponse.json({ error: "No update check has succeeded" }, { status: 503 })
    })
  )
  renderSettings()
  const select = await screen.findByLabelText("Update channel")
  await screen.findByText("v1.38.0-nightly.20261201")

  fireEvent.change(select, { target: { value: "stable" } })

  expect(await screen.findByText("no update")).toBeTruthy()
  expect(latestRequests).toBe(2)
})

it("shows the notes of the running version that the new channel finds", async () => {
  server.use(
    http.get("*/api/version/latest", () => new HttpResponse(null, { status: 204 })),
    http.get("*/api/version/whats-new", () => channel === "nightly"
      ? HttpResponse.json({ tag_name: "v1.38.0-nightly.20261201", html_url: "https://example.invalid", published_at: "2026-12-01T02:40:00Z", body: "" })
      : new HttpResponse(null, { status: 204 }))
  )
  renderSettings()
  const select = await screen.findByLabelText("Update channel")
  await screen.findByText("no notes")

  fireEvent.change(select, { target: { value: "nightly" } })
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Switch to Nightly" }))

  expect(await screen.findByText("notes v1.38.0-nightly.20261201")).toBeTruthy()
})

it("saves nothing when the user picks the channel that already shows", async () => {
  renderSettings()
  const select = await screen.findByLabelText("Update channel")

  fireEvent.change(select, { target: { value: "stable" } })

  await waitFor(() => expect(latestRequests).toBe(1))
  expect(saved).toEqual([])
})

it("tells a nightly build on Stable that it stays on its build until a newer stable release", async () => {
  buildChannel = "nightly"
  renderSettings()

  expect(await screen.findByText(/This nightly build stays installed until a newer stable release ships/)).toBeTruthy()
})
