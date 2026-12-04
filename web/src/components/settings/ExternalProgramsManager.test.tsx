/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { ExternalProgram, ExternalProgramPayload } from "@/types"

const mocks = vi.hoisted(() => ({
  listExternalPrograms: vi.fn(),
  updateExternalProgram: vi.fn(),
  deleteExternalProgram: vi.fn(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/lib/api", () => ({
  APIError: class extends Error {
    status: number
    data: unknown
    constructor(message: string, status: number, data: unknown) {
      super(message)
      this.status = status
      this.data = data
    }
  },
  api: {
    listExternalPrograms: mocks.listExternalPrograms,
    updateExternalProgram: mocks.updateExternalProgram,
    deleteExternalProgram: mocks.deleteExternalProgram,
  },
}))

import { TooltipProvider } from "@/components/ui/tooltip"
import { APIError } from "@/lib/api"
import { ExternalProgramsManager } from "./ExternalProgramsManager"

const PROGRAM: ExternalProgram = {
  id: 1,
  name: "Old name",
  path: "/opt/old",
  args_template: "{hash}",
  enabled: true,
  use_terminal: false,
  path_mappings: [],
  created_at: "",
  updated_at: "",
}

function renderManager() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <ExternalProgramsManager />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function renameProgram(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: "kit.edit" }))
  const dialog = await screen.findByRole("dialog")
  fireEvent.change(within(dialog).getByLabelText("externalPrograms.nameLabel"), { target: { value: name } })
  fireEvent.click(within(dialog).getByRole("button", { name: "externalPrograms.save" }))
}

const sentPayloads = () => mocks.updateExternalProgram.mock.calls.map(([, payload]) => payload as ExternalProgramPayload)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe("ExternalProgramsManager", () => {
  it("keeps a saved edit when the switch is pressed before the list refetch answers", async () => {
    mocks.listExternalPrograms.mockResolvedValueOnce([PROGRAM]).mockReturnValue(new Promise(() => {}))
    mocks.updateExternalProgram.mockImplementation((id: number, payload: ExternalProgramPayload) => Promise.resolve({ ...PROGRAM, ...payload, id }))
    renderManager()

    await renameProgram("New name")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(screen.getByRole("switch", { name: "kit.enabled" }))

    await waitFor(() => expect(mocks.updateExternalProgram).toHaveBeenCalledTimes(2))
    expect(sentPayloads()[1]).toMatchObject({ name: "New name", enabled: false })
  })

  it("sends an edit only after the switch save of the same program ends", async () => {
    mocks.listExternalPrograms.mockResolvedValue([PROGRAM])
    let finishSwitch: (program: ExternalProgram) => void = () => {}
    mocks.updateExternalProgram
      .mockImplementationOnce(() => new Promise((resolve) => { finishSwitch = resolve }))
      .mockImplementation((id: number, payload: ExternalProgramPayload) => Promise.resolve({ ...PROGRAM, ...payload, id }))
    renderManager()

    fireEvent.click(await screen.findByRole("switch", { name: "kit.enabled" }))
    await waitFor(() => expect(mocks.updateExternalProgram).toHaveBeenCalledTimes(1))
    await renameProgram("New name")
    expect(mocks.updateExternalProgram).toHaveBeenCalledTimes(1)

    finishSwitch({ ...PROGRAM, enabled: false })
    const save = within(screen.getByRole("dialog")).getByRole("button", { name: "externalPrograms.save" })
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false))
    fireEvent.click(save)

    await waitFor(() => expect(mocks.updateExternalProgram).toHaveBeenCalledTimes(2))
    expect(sentPayloads()[1]).toMatchObject({ name: "New name", enabled: false })
  })
})

describe("ExternalProgramsManager delete", () => {
  it("drops the program at once and brings it back when the server refuses", async () => {
    mocks.listExternalPrograms.mockResolvedValueOnce([PROGRAM]).mockReturnValue(new Promise(() => {}))
    let refuse: (error: Error) => void = () => {}
    mocks.deleteExternalProgram.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject }))
    renderManager()

    fireEvent.click(await screen.findByRole("button", { name: "externalPrograms.delete" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "externalPrograms.deleteConfirm" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await waitFor(() => expect(screen.queryByText("Old name")).toBeNull())
    await waitFor(() => expect(mocks.deleteExternalProgram).toHaveBeenCalledWith(1, false))
    refuse(new Error("refused"))
    expect(await screen.findByText("Old name")).toBeTruthy()
  })

  it("lists the automations that use the program when the server refuses, and deletes on Delete anyway", async () => {
    mocks.listExternalPrograms.mockResolvedValueOnce([PROGRAM]).mockReturnValue(new Promise(() => {}))
    mocks.deleteExternalProgram
      .mockRejectedValueOnce(new APIError("in use", 409, { automations: [{ id: 7, instanceId: 1, name: "Run on complete" }] }))
      .mockResolvedValueOnce(undefined)
    renderManager()

    fireEvent.click(await screen.findByRole("button", { name: "externalPrograms.delete" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "externalPrograms.deleteConfirm" }))

    const conflict = await screen.findByRole("alertdialog")
    expect(await within(conflict).findByText("Run on complete")).toBeTruthy()
    expect(within(conflict).getByText("externalPrograms.deleteConflictIntro")).toBeTruthy()
    expect(screen.getByText("Old name")).toBeTruthy()

    fireEvent.click(within(conflict).getByRole("button", { name: "externalPrograms.deleteAnyway" }))
    await waitFor(() => expect(mocks.deleteExternalProgram).toHaveBeenLastCalledWith(1, true))
    await waitFor(() => expect(screen.queryByText("Old name")).toBeNull())
  })

  it("keeps the open delete confirmation of another program when an earlier delete is refused for its automations", async () => {
    const other: ExternalProgram = { ...PROGRAM, id: 2, name: "Other name" }
    mocks.listExternalPrograms.mockResolvedValueOnce([PROGRAM, other]).mockReturnValue(new Promise(() => {}))
    let refuse: (error: Error) => void = () => {}
    mocks.deleteExternalProgram.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject })).mockResolvedValueOnce(undefined)
    renderManager()

    const row = async (name: string) => (await screen.findByText(name)).closest("li") ?? document.body
    fireEvent.click(within(await row("Old name")).getByRole("button", { name: "externalPrograms.delete" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "externalPrograms.deleteConfirm" }))
    await waitFor(() => expect(screen.queryByText("Old name")).toBeNull())

    fireEvent.click(within(await row("Other name")).getByRole("button", { name: "externalPrograms.delete" }))
    await screen.findByRole("alertdialog")
    refuse(new APIError("in use", 409, { automations: [{ id: 7, name: "Run on complete" }] }))
    expect(await screen.findByText("Old name")).toBeTruthy()

    const confirm = screen.getByRole("alertdialog")
    expect(within(confirm).queryByText("Run on complete")).toBeNull()
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith("externalPrograms.toasts.deleteFailed")
    fireEvent.click(within(confirm).getByRole("button", { name: "externalPrograms.deleteConfirm" }))
    await waitFor(() => expect(mocks.deleteExternalProgram).toHaveBeenLastCalledWith(2, false))
  })
})
