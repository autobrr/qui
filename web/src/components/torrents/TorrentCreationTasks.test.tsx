/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { BELOW_LG_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { TorrentCreationStatus, TorrentCreationTask } from "@/types"
import { TorrentCreationTasks } from "./TorrentCreationTasks"
import { TorrentCreationTasksDialog } from "./TorrentCreationTasksDialog"
const incognito = vi.hoisted(() => ({ on: false }))

vi.mock("@/lib/api", () => ({ api: { getTorrentCreationTasks: vi.fn(), deleteTorrentCreationTask: vi.fn(), downloadTorrentFile: vi.fn() } }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))
vi.mock("@/hooks/useDateTimeFormatters", () => {
  const formatters = { formatDate: () => "2024-06-15 14:30" }
  return { useDateTimeFormatters: () => formatters }
})
vi.mock("react-i18next", async (original) => {
  const translation = {
    i18n: { language: "en" },
    t: (key: string, values?: { number?: number; site?: string; options?: string }) =>
      [key, values?.number, values?.site, values?.options].filter(Boolean).join(" "),
  }
  return { ...await original<typeof import("react-i18next")>(), useTranslation: () => translation }
})

function mockTasks(tasks: TorrentCreationTask[]) {
  vi.mocked(api.getTorrentCreationTasks).mockImplementation(async (_instanceId, engine) =>
    tasks.filter((task) => (task.engine ?? "qbittorrent") === engine))
}

const remoteReads = () => vi.mocked(api.getTorrentCreationTasks).mock.calls.filter(([, engine]) => engine === "qbittorrent").length

afterEach(() => {
  incognito.on = false
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it.each<[TorrentCreationStatus | undefined, number]>([
  ["Running", 2000],
  ["Queued", 2000],
  ["Finished", 30000],
  [undefined, 30000],
])("polls %s tasks after %i ms", async (status, interval) => {
  vi.useFakeTimers()
  const tasks: TorrentCreationTask[] = status ? [{
    taskID: "synthetic-task",
    sourcePath: "/synthetic/sample.iso",
    pieceSize: 16384,
    private: false,
    status,
    timeAdded: "2024-06-15T14:30:45Z",
  }] : []
  mockTasks(tasks)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(remoteReads()).toBe(1)

  await act(() => vi.advanceTimersByTimeAsync(interval - 1))
  expect(remoteReads()).toBe(1)
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(remoteReads()).toBe(2)
  cleanup()
  client.clear()
})

it.each<[TorrentCreationStatus, string]>([
  ["Running", "creationTasks.statusLabels.Running"],
  ["FutureStatus" as TorrentCreationStatus, "common:status.unknown"],
])("renders translated label key for %s without falling back to the raw status", async (status, expectedKey) => {
  mockTasks([{
    taskID: "synthetic-task",
    sourcePath: "/synthetic/sample.iso",
    pieceSize: 16384,
    private: false,
    status,
    timeAdded: "2024-06-15T14:30:45Z",
  }])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  expect(await screen.findByText(expectedKey)).toBeTruthy()
  expect(screen.queryByText(status)).toBeNull()
  client.clear()
})

it("restores a failed deletion and keeps the other engine's latest result", async () => {
  const remote: TorrentCreationTask = {
    taskID: "synthetic-task",
    sourcePath: "/synthetic/sample.iso",
    pieceSize: 16384,
    private: false,
    status: "Finished",
    timeAdded: "2024-06-15T14:30:45Z",
  }
  const local: TorrentCreationTask = {
    ...remote,
    taskID: "local-task",
    sourcePath: "/synthetic/local.iso",
    status: "Running",
    engine: "mkbrr",
  }
  mockTasks([remote, local])
  let failDelete: (error: Error) => void = () => {}
  vi.mocked(api.deleteTorrentCreationTask).mockImplementation(() => new Promise((_resolve, reject) => {
    failDelete = reject
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  const deleteButton = await screen.findByRole("button", { name: "creationTasks.deleteTask" })
  await userEvent.click(deleteButton)
  await waitFor(() => expect(screen.queryAllByText("sample.iso")).toHaveLength(0))

  const localKey = ["torrent-creation-tasks", 1, "mkbrr"]
  const finished = { ...local, status: "Finished" } as const
  mockTasks([remote, finished])
  await act(() => client.refetchQueries({ queryKey: localKey }))
  vi.mocked(api.getTorrentCreationTasks).mockImplementation(async (_instanceId, engine) => {
    if (engine === "mkbrr") throw new Error("task status is temporarily unavailable")
    return [remote]
  })

  await act(async () => failDelete(new Error("boom")))
  expect(await screen.findByText("sample.iso")).toBeTruthy()
  expect(client.getQueryData(localKey)).toEqual([finished])
  client.clear()
})

it.each([false, true])("masks details in incognito and downloads the same artifacts (compact layout: %s)", async (compact) => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: compact && query === BELOW_LG_QUERY,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  const filePath = "/synthetic/private-out.torrent"
  const errorMessage = "no compatible piece length for one.example with these creation options"
  const finished: TorrentCreationTask = {
    taskID: "local-test", sourcePath: "/synthetic/private-source.iso", pieceSize: 16384,
    private: true, status: "Finished", timeAdded: "2024-06-15T14:30:45Z",
    engine: "mkbrr", warnings: [{ code: "saveFailed", number: 1 }],
    artifacts: [
      { index: 0, trackerHosts: ["one.example"], pieceSize: 16384, reused: true, filePath },
      { index: 1, trackerHosts: ["two.example"], pieceSize: 32768, reused: false },
    ],
  }
  mockTasks([
    finished,
    { ...finished, taskID: "remote-test", engine: "qbittorrent", warnings: [{ code: "skippedOptions", options: ["entropy", "noDate"] }], artifacts: undefined },
    { ...finished, taskID: "failed-test", status: "Failed", warnings: undefined, artifacts: undefined, errorMessage },
  ])
  vi.mocked(api.downloadTorrentFile).mockResolvedValue(undefined)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = () => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const ui = render(page())

  expect(await screen.findAllByText("creationTasks.localEngine")).toHaveLength(2)
  expect(Boolean(screen.queryByRole("table"))).toBe(!compact)
  expect(screen.getByText("creationTasks.qbittorrentEngine")).toBeTruthy()
  expect(screen.getByText("creationTasks.warnings.skippedOptions creatorDialog.entropy and creatorDialog.noDate")).toBeTruthy()
  expect(screen.getByText("creationTasks.warnings.saveFailed 1")).toBeTruthy()
  expect(screen.getByText(filePath)).toBeTruthy()
  expect(screen.getByText(errorMessage)).toBeTruthy()
  expect(screen.getByRole("button", { name: "creationTasks.downloadArtifact 1 one.example" })).toBeTruthy()

  incognito.on = true
  ui.rerender(page())
  const fake = renderHook(() => useIncognito()).result.current
  expect(screen.getByText(fake.filePath(filePath))).toBeTruthy()
  expect(screen.getByText(fake.reason(errorMessage))).toBeTruthy()
  expect(ui.container.innerHTML).not.toMatch(/one\.example|two\.example|private-out\.torrent|private-source\.iso/)
  const user = userEvent.setup()
  const first = screen.getByRole("button", { name: `creationTasks.downloadArtifact 1 ${fake.tracker("one.example")}` })
  const second = screen.getByRole("button", { name: `creationTasks.downloadArtifact 2 ${fake.tracker("two.example")}` })
  const remote = screen.getByRole("button", { name: "creationTasks.downloadTorrent" })
  await user.click(first)
  await user.click(second)
  await user.click(remote)
  expect(api.downloadTorrentFile).toHaveBeenNthCalledWith(1, 1, "local-test", 0)
  expect(api.downloadTorrentFile).toHaveBeenNthCalledWith(2, 1, "local-test", 1)
  expect(api.downloadTorrentFile).toHaveBeenNthCalledWith(3, 1, "remote-test", undefined)
  client.clear()
})

it("shows qBittorrent times without a zone unchanged and lists them after the known times", async () => {
  const task: TorrentCreationTask = {
    taskID: "undated", sourcePath: "/synthetic/undated.iso", pieceSize: 16384, private: false, status: "Finished", timeAdded: "",
  }
  mockTasks([
    { ...task, taskID: "known", sourcePath: "/synthetic/known.iso", timeAdded: "2026-12-14T10:00:00.5Z" },
    { ...task, taskID: "legacy", sourcePath: "/synthetic/legacy.iso", timeAdded: "Mon Dec 14 12:00:00 2026" },
    { ...task, taskID: "older", sourcePath: "/synthetic/older.iso", timeAdded: "Mon Sep 7 08:00:00 2026" },
    task,
    { ...task, taskID: "local", sourcePath: "/synthetic/local.iso", timeAdded: "2026-12-14T11:00:00Z", engine: "mkbrr" },
  ])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  await screen.findByText("legacy.iso")
  const order = ["local.iso", "known.iso", "legacy.iso", "older.iso", "undated.iso"]
  expect(screen.getAllByText(/\.iso$/).map((name) => name.textContent)).toEqual(order)
  expect(screen.getByText("Mon Dec 14 12:00:00 2026")).toBeTruthy()
  client.clear()
})

it("keeps local tasks current and shows the error when qBittorrent fails", async () => {
  vi.useFakeTimers()
  const local: TorrentCreationTask = {
    taskID: "local-test", sourcePath: "/synthetic/local", pieceSize: 16384, private: true, status: "Running",
    timeAdded: "2024-06-15T14:30:45Z", engine: "mkbrr",
  }
  let status: TorrentCreationStatus = "Running"
  vi.mocked(api.getTorrentCreationTasks).mockImplementation(async (_instanceId, engine) => {
    if (engine === "qbittorrent") throw new Error("qBittorrent is offline")
    return [{ ...local, status }]
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByText("qBittorrent is offline")).toBeTruthy()
  expect(screen.getByText("creationTasks.statusLabels.Running")).toBeTruthy()
  expect(screen.queryAllByRole("button", { name: "creationTasks.deleteTask" })).toHaveLength(0)

  status = "Finished"
  await act(() => vi.advanceTimersByTimeAsync(2001))
  expect(screen.getByText("qBittorrent is offline")).toBeTruthy()
  expect(screen.getByRole("button", { name: "creationTasks.downloadTorrent" })).toBeTruthy()
  expect(screen.getByRole("button", { name: "creationTasks.deleteTask" })).toBeTruthy()
  cleanup()
  client.clear()
})

it("shows what is loading and which step a local task is in while qBittorrent has not answered", async () => {
  vi.useFakeTimers()
  const local: TorrentCreationTask = {
    taskID: "local-test", sourcePath: "/synthetic/local", pieceSize: 0, private: true, status: "Running",
    timeAdded: "2024-06-15T14:30:45Z", engine: "mkbrr",
  }
  let tasks: TorrentCreationTask[] = []
  vi.mocked(api.getTorrentCreationTasks).mockImplementation((_instanceId, engine) =>
    engine === "qbittorrent" ? new Promise(() => {}) : Promise.resolve(tasks))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(screen.getByRole("status").textContent).toBe("creationTasks.loading")

  tasks = [{ ...local, phase: "planning" }]
  await act(() => vi.advanceTimersByTimeAsync(30001))
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.getByText("creationTasks.phases.planning")).toBeTruthy()
  expect(screen.queryByText(/%/)).toBeNull()

  tasks = [{ ...local, phase: "hashing" }]
  await act(() => vi.advanceTimersByTimeAsync(2001))
  expect(screen.getByText("creationTasks.phases.hashing 0%")).toBeTruthy()
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0")

  tasks = [{ ...local, phase: "hashing", progress: 42 }]
  await act(() => vi.advanceTimersByTimeAsync(2001))
  expect(screen.getByText("creationTasks.phases.hashing 42%")).toBeTruthy()
  cleanup()
  client.clear()
})

it("offers Create torrent on an empty list", async () => {
  mockTasks([])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const create = vi.fn()

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={create} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  await userEvent.click(await screen.findByRole("button", { name: /creationTasks.noTasks/ }))
  expect(create).toHaveBeenCalledTimes(1)
  client.clear()
})

it("renders TorrentCreationTasksDialog with instance name and forwards empty-list create", async () => {
  mockTasks([])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const create = vi.fn()

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasksDialog instanceId={1} instanceName="Main" open onOpenChange={vi.fn()} onCreateTorrent={create} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  expect(screen.getByRole("heading", { name: "creationTasks.dialogTitle — Main" })).toBeTruthy()
  await userEvent.click(await screen.findByRole("button", { name: /creationTasks.noTasks/ }))
  expect(create).toHaveBeenCalledTimes(1)
  client.clear()
})
