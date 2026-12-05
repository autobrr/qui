/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ChangeEvent, ReactNode } from "react"
import { toast } from "sonner"
import { beforeEach, expect, it, vi } from "vitest"

import { UpdateChannelSettings } from "@/components/settings/UpdateChannelSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { api } from "@/lib/api"
import { server } from "@/test/msw/server"
import { formatBytes } from "@/lib/utils"
import type { DatabaseShrinkStatus, UpdateChannel } from "@/types"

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
let engine: string | null
let shrink: DatabaseShrinkStatus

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
  engine = "sqlite"
  shrink = { available: true, fileBytes: 50 * 1024 * 1024, freeBytes: 10 * 1024 * 1024 * 1024, needBytes: 100 * 1024 * 1024, preMigrationCopy: { fits: true, freeBytes: 10 * 1024 * 1024 * 1024 }, restartAvailable: true, pending: false }
  server.use(
    http.get("*/api/application/info", () => engine === null
      ? new HttpResponse(null, { status: 500 })
      : HttpResponse.json({ database: { engine, target: "" }, experimentalFeatures: [] })),
    http.get("*/api/database/shrink", () => HttpResponse.json(shrink)),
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
  expect(await within(dialog).findByText(/qui saves a copy in the data folder, so that you can go back to Stable/)).toBeTruthy()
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

it("shows the picked channel and keeps the picker off while the save runs, and the old one with an error when it fails", async () => {
  channel = "nightly"
  const toastError = vi.spyOn(toast, "error")
  let fail = () => {}
  const failed = new Promise<void>((resolve) => {
    fail = resolve
  })
  server.use(http.put("*/api/update-channel", async () => {
    await failed
    return HttpResponse.json({ error: "disk full" }, { status: 500 })
  }))
  renderSettings()
  const select = await screen.findByLabelText<HTMLSelectElement>("Update channel")
  await waitFor(() => expect(select.value).toBe("nightly"))

  fireEvent.change(select, { target: { value: "stable" } })

  await waitFor(() => expect(select.value).toBe("stable"))
  expect(select.disabled).toBe(true)
  fail()
  await waitFor(() => expect(select.value).toBe("nightly"))
  expect(select.disabled).toBe(false)
  expect(toastError).toHaveBeenCalledWith("disk full")
})

it("saves nothing when the user picks the channel that already shows", async () => {
  renderSettings()
  const select = await screen.findByLabelText("Update channel")

  fireEvent.change(select, { target: { value: "stable" } })

  await waitFor(() => expect(latestRequests).toBe(1))
  expect(saved).toEqual([])
})

async function openNightlyDialog() {
  renderSettings()
  fireEvent.change(await screen.findByLabelText("Update channel"), { target: { value: "nightly" } })
  return screen.findByRole("alertdialog")
}

it("tells a SQLite user that qui saves a copy, and shows no low-space line when the copy fits", async () => {
  const dialog = await openNightlyDialog()

  expect(await within(dialog).findByText(/Nightly builds come from the latest development code\. .* Before a nightly changes the database, qui saves a copy in the data folder/)).toBeTruthy()
  await waitFor(() => expect(within(dialog).queryByRole("status")).toBeNull())
  expect(within(dialog).queryByText(/pg_dump/)).toBeNull()
  expect(within(dialog).queryByText(/back up the qui config folder/)).toBeNull()
})

it("warns a SQLite user when the server says the copy does not fit, with the free space of the folder where the copy goes", async () => {
  shrink = { ...shrink, fileBytes: 2 * 1024 * 1024 * 1024, freeBytes: 40 * 1024 * 1024 * 1024, preMigrationCopy: { fits: false, freeBytes: 2.5 * 1024 * 1024 * 1024 } }
  const dialog = await openNightlyDialog()

  const line = await within(dialog).findByRole("status")
  expect(line.textContent).toBe(`Your database is ${formatBytes(shrink.fileBytes)} and the disk has ${formatBytes(shrink.preMigrationCopy.freeBytes)} free. qui keeps part of the disk free, so it may not have room for a copy.`)
  expect(line.closest("#" + CSS.escape(dialog.getAttribute("aria-describedby") ?? ""))).toBeNull()
  expect(within(dialog).getByText(/qui saves a copy in the data folder if the disk has room for it\. To keep a way back to Stable, back up the database first\./)).toBeTruthy()
  expect(within(dialog).queryByText(/so that you can go back to Stable/)).toBeNull()
})

it("asks a SQLite user for a backup first while the shrink status loads", async () => {
  server.use(http.get("*/api/database/shrink", () => new Promise<never>(() => undefined)))
  const dialog = await openNightlyDialog()

  expect(await within(dialog).findByText(/qui saves a copy in the data folder if the disk has room for it\. To keep a way back to Stable, back up the database first\./)).toBeTruthy()
  expect(within(dialog).queryByText(/so that you can go back to Stable/)).toBeNull()
  expect(within(dialog).queryByRole("status")).toBeNull()
})

it("asks a SQLite user for a backup first when the shrink status fails", async () => {
  let shrinkRequests = 0
  server.use(http.get("*/api/database/shrink", () => {
    shrinkRequests++
    return HttpResponse.json({ error: "read free disk space" }, { status: 500 })
  }))
  const dialog = await openNightlyDialog()

  await waitFor(() => expect(shrinkRequests).toBe(1))
  expect(await within(dialog).findByText(/qui saves a copy in the data folder if the disk has room for it\. To keep a way back to Stable, back up the database first\./)).toBeTruthy()
  expect(within(dialog).queryByText(/so that you can go back to Stable/)).toBeNull()
  expect(within(dialog).queryByRole("status")).toBeNull()
})

it("tells a Postgres user that qui keeps no copy and to run pg_dump first", async () => {
  engine = "postgres"
  shrink = { ...shrink, available: false, preMigrationCopy: { fits: false, freeBytes: 0 } }
  const dialog = await openNightlyDialog()

  expect(await within(dialog).findByText(/qui keeps no copy of a Postgres database\. To keep a way back to Stable, back up the database with pg_dump first\./)).toBeTruthy()
  expect(within(dialog).queryByText(/qui saves a copy/)).toBeNull()
  expect(within(dialog).queryByRole("status")).toBeNull()
})

it("asks for a backup of the database, and names no copy and no pg_dump, while the database engine is unknown", async () => {
  engine = null
  const dialog = await openNightlyDialog()

  expect(within(dialog).getByText("Nightly builds come from the latest development code. After you install one, qui can't go back to Stable until the next stable release comes out. To keep a way back to Stable, back up the database first.")).toBeTruthy()
  expect(within(dialog).queryByText(/qui saves a copy/)).toBeNull()
  expect(within(dialog).queryByText(/pg_dump/)).toBeNull()
  expect(within(dialog).queryByRole("status")).toBeNull()
})

it("tells a nightly build on Stable on SQLite to restore the copy of the database, with a link to the rollback steps", async () => {
  buildChannel = "nightly"
  renderSettings()

  const link = await screen.findByRole("link", { name: "restore the copy of the database" })
  expect(link.getAttribute("href")).toBe("https://getqui.com/docs/getting-started/installation#roll-back-an-update")
  expect(link.closest("p")?.textContent).toBe("This nightly build stays installed until a newer stable release ships. qui never downgrades, because a nightly can change the database in ways that an older release cannot read. To go back to Stable, restore the copy of the database that qui saved before the update, or your own backup from before it.")
})

it("tells a nightly build on Stable on Postgres to restore a pg_dump backup, with a link to the rollback steps", async () => {
  buildChannel = "nightly"
  engine = "postgres"
  renderSettings()

  const link = await screen.findByRole("link", { name: "restore a pg_dump backup" })
  expect(link.getAttribute("href")).toBe("https://getqui.com/docs/getting-started/installation#roll-back-an-update")
  expect(link.closest("p")?.textContent).toMatch(/qui never downgrades, .* To go back to Stable, restore a pg_dump backup from before the update\.$/)
  expect(screen.queryByText(/copy of the database/)).toBeNull()
})

it("tells a nightly build on Stable that it never downgrades, and names no way back while the engine is unknown", async () => {
  buildChannel = "nightly"
  engine = null
  renderSettings()

  expect(await screen.findByText("This nightly build stays installed until a newer stable release ships. qui never downgrades, because a nightly can change the database in ways that an older release cannot read.")).toBeTruthy()
  expect(screen.queryByRole("link")).toBeNull()
})
