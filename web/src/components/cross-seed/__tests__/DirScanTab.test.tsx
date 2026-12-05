/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const query = { data: undefined as unknown, isLoading: false, isError: false }
  const mutation = { mutate: (_: unknown, options?: { onError?: (error: Error) => void }) => { if (failing.error) options?.onError?.(failing.error) }, mutateAsync: () => Promise.resolve(), isPending: false }
  const settings = {
    id: 1, enabled: true, matchMode: "strict", sizeTolerancePercent: 5, minPieceRatio: 98, maxSearcheesPerRun: 0, maxSearcheeAgeDays: 0,
    allowPartial: false, skipPieceBoundarySafetyCheck: false, startPaused: false, downloadMissingFiles: false, category: "", tags: [],
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
  }
  return { query, mutation, settings: { ...query, data: settings }, directories: { data: [] as unknown[], isLoading: false }, runs: query, injections: query }
})

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown> | string) => {
      if (typeof opts !== "object") return key
      if ("category" in opts) return `${key}:${String(opts.category)}`
      if ("error" in opts) return `${key}:${String(opts.error)}`
      return key
    },
  }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const failing = vi.hoisted(() => ({ error: null as Error | null }))
const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognitoState.on ? on : off }
})
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatISOTimestamp: (value: string) => value }),
}))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => mocks.query }))
vi.mock("@/lib/api", () => ({ api: {} }))
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-query")>(),
  useQueries: () => [],
}))
vi.mock("@/hooks/useDirScan", async (importOriginal) => ({
  isRunActive: (await importOriginal<typeof import("@/hooks/useDirScan")>()).isRunActive,
  useCancelDirScan: () => mocks.mutation,
  useCreateDirScanDirectory: () => mocks.mutation,
  useDeleteDirScanDirectory: () => mocks.mutation,
  useDirScanDirectories: () => mocks.directories,
  useDirScanRunInjections: () => mocks.injections,
  useDirScanRuns: () => mocks.runs,
  useDirScanSettings: () => mocks.settings,
  useDirScanStatus: () => mocks.query,
  useRequeueDirScanNoMatch: () => mocks.mutation,
  useResetDirScanFiles: () => mocks.mutation,
  useTriggerDirScan: () => mocks.mutation,
  useUpdateDirScanDirectory: () => mocks.mutation,
  useUpdateDirScanSettings: () => mocks.mutation,
}))

import { TooltipProvider } from "@/components/ui/tooltip"
import { toast } from "sonner"
import { planted, plantedValuesIn } from "@/test/planted"
import type { DirScanDirectory, DirScanRun, DirScanRunInjection, InstanceResponse } from "@/types"
import { DirScanTab } from "../DirScanTab"

afterEach(() => {
  cleanup()
  incognitoState.on = false
  failing.error = null
  mocks.directories = { data: [], isLoading: false }
  mocks.runs = mocks.query
  mocks.injections = mocks.query
})

const caps = (read: boolean, identity: boolean) => ({ read, identity, trustedIdentity: false, write: read, content: false })
const instance = (id: number, name: string, read: boolean, identity: boolean, local = false) =>
  ({ id, name, hasLocalFilesystemAccess: local, capabilities: caps(read, identity) }) as unknown as InstanceResponse

const local = instance(1, "local", true, true, true)
const exec = instance(2, "remote exec", true, true)
const sftp = instance(3, "remote sftp", true, false)
const none = instance(4, "no access", false, false)

const note = "dirScan.directoryDialog.remoteNoIdentityNote"
const warning = "dirScan.noLocalAccessWarning"

function addButton() {
  const [header] = screen.getAllByRole("button", { name: /dirScan\.addDirectory/ })
  return header
}

describe("DirScanTab scan targets", () => {
  it.each([
    { name: "no instance qui can read", instances: [none], wantWarning: true },
    { name: "a local instance", instances: [local], wantWarning: false },
    { name: "only a remote instance", instances: [none, sftp], wantWarning: false },
  ])("warns for $name", ({ instances, wantWarning }) => {
    render(<DirScanTab instances={instances} />)

    expect(screen.queryByText(warning) !== null).toBe(wantWarning)
    expect((addButton() as HTMLButtonElement).disabled).toBe(wantWarning)
  })

  it.each([
    { name: "a local target", instances: [local], wantNote: false },
    { name: "a remote target with identity", instances: [exec], wantNote: false },
    { name: "a remote target without identity", instances: [sftp], wantNote: true },
    { name: "a list that leaves out an instance with no access", instances: [none, exec], wantNote: false },
  ])("the directory dialog on $name", ({ instances, wantNote }) => {
    render(<DirScanTab instances={instances} />)

    fireEvent.click(addButton())

    expect(screen.queryByText(note) !== null).toBe(wantNote)
  })
})

describe("DirScanTab incognito", () => {
  it("shows no planted path, category, torrent name, hash, tracker or message on a directory and its runs", () => {
    incognitoState.on = true
    const directory: DirScanDirectory = {
      id: 1, path: planted.path, category: planted.category, tags: [planted.tag], allowedDownloadClients: [], enabled: true,
      targetInstanceId: 1, scanIntervalMinutes: 60, skipIndividualEpisodes: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
    }
    const run: DirScanRun = {
      id: 1, directoryId: 1, status: "failed", triggeredBy: "manual", filesFound: 1, filesSkipped: 0, matchesFound: 1, torrentsAdded: 0,
      errorMessage: planted.message, startedAt: "2026-01-01T00:00:00Z",
    }
    const injection: DirScanRunInjection = {
      id: 1, runId: 1, directoryId: 1, status: "failed", searcheeName: planted.name, torrentName: planted.name, infoHash: planted.hash,
      contentType: "tv", indexerName: planted.indexer, trackerDomain: planted.tracker, trackerDisplayName: planted.indexer,
      savePath: planted.path, category: planted.category, tags: [planted.tag], errorMessage: planted.message, createdAt: "2026-01-01T00:00:00Z",
    }
    mocks.directories = { data: [directory], isLoading: false }
    mocks.runs = { ...mocks.query, data: [run] }
    mocks.injections = { ...mocks.query, data: [injection] }
    const view = render(<TooltipProvider><DirScanTab instances={[local]} /></TooltipProvider>)

    fireEvent.click(screen.getByText("dirScan.interval"))
    const [expand] = screen.getAllByRole("button").filter(button => button.closest("tr"))
    fireEvent.click(expand)
    fireEvent.click(screen.getByText("dirScan.showError"))

    expect(screen.getByText("dirScan.table.release")).toBeTruthy()
    expect(plantedValuesIn(view.container.textContent)).toEqual([])
  })

  it("hides the backend error of a scan that fails to start", () => {
    incognitoState.on = true
    failing.error = new Error(`directory ${planted.path} is not readable`)
    const directory: DirScanDirectory = {
      id: 1, path: planted.path, tags: [], allowedDownloadClients: [], enabled: true,
      targetInstanceId: 1, scanIntervalMinutes: 60, skipIndividualEpisodes: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
    }
    mocks.directories = { data: [directory], isLoading: false }
    render(<TooltipProvider><DirScanTab instances={[local]} /></TooltipProvider>)

    const start = document.querySelector(".lucide-play")?.closest("button")
    if (!start) throw new Error("no start button")
    fireEvent.click(start)

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(plantedValuesIn(JSON.stringify(vi.mocked(toast.error).mock.calls))).toEqual([])
  })
})
