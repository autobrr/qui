/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { api } from "@/lib/api"
import type { TorrentCreationStatus, TorrentCreationTask } from "@/types"
import { TorrentCreationTasks } from "./TorrentCreationTasks"
import { TorrentCreationTasksDialog } from "./TorrentCreationTasksDialog"


vi.mock("@/lib/api", () => ({ api: { getTorrentCreationTasks: vi.fn(), deleteTorrentCreationTask: vi.fn() } }))
vi.mock("@/hooks/useDateTimeFormatters", () => {
  const formatters = { formatDate: () => "2024-06-15 14:30" }
  return { useDateTimeFormatters: () => formatters }
})
vi.mock("react-i18next", () => {
  const translation = { t: (key: string) => key }
  return { useTranslation: () => translation }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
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
  vi.mocked(api.getTorrentCreationTasks).mockResolvedValue(tasks)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentCreationTasks instanceId={1} onCreateTorrent={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(api.getTorrentCreationTasks).toHaveBeenCalledTimes(1)

  await act(() => vi.advanceTimersByTimeAsync(interval - 1))
  expect(api.getTorrentCreationTasks).toHaveBeenCalledTimes(1)
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(api.getTorrentCreationTasks).toHaveBeenCalledTimes(2)
  cleanup()
  client.clear()
})

it.each<[TorrentCreationStatus, string]>([
  ["Running", "creationTasks.statusLabels.Running"],
  ["FutureStatus" as TorrentCreationStatus, "common:status.unknown"],
])("renders translated label key for %s without falling back to the raw status", async (status, expectedKey) => {
  vi.mocked(api.getTorrentCreationTasks).mockResolvedValue([{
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

  expect(await screen.findAllByText(expectedKey)).toHaveLength(2)
  expect(screen.queryByText(status)).toBeNull()
  client.clear()
})

it("hides a deleted task at once and brings it back when the delete fails", async () => {
  vi.mocked(api.getTorrentCreationTasks).mockResolvedValue([{
    taskID: "synthetic-task",
    sourcePath: "/synthetic/sample.iso",
    pieceSize: 16384,
    private: false,
    status: "Finished",
    timeAdded: "2024-06-15T14:30:45Z",
  }])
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

  const [deleteButton] = await screen.findAllByRole("button", { name: "creationTasks.deleteTask" })
  await userEvent.click(deleteButton)
  await waitFor(() => expect(screen.queryAllByText("sample.iso")).toHaveLength(0))

  await act(async () => failDelete(new Error("boom")))
  expect(await screen.findAllByText("sample.iso")).toHaveLength(2)
  client.clear()
})

it("offers Create torrent on an empty list", async () => {
  vi.mocked(api.getTorrentCreationTasks).mockResolvedValue([])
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
  vi.mocked(api.getTorrentCreationTasks).mockResolvedValue([])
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
