/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createRef, type ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { UnsavedHandle } from "@/components/cross-seed/unsaved"
import type { RouteDraft } from "@/components/cross-seed/CrossSeedRouteForm"
import type { CrossSeedRoute, FilesystemCapabilities, Instance } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: { instances: [] as unknown[], updateInstance: vi.fn(), isUpdating: false },
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  routeFormProps: [] as { localWrite: boolean; draft: RouteDraft | null; onDraftChange: (draft: RouteDraft | null) => void }[],
  translation: { t: (key: string) => key },
  getCrossSeedRoute: vi.fn().mockResolvedValue(null),
  getInstances: vi.fn().mockResolvedValue([]),
  routes: { data: [] as CrossSeedRoute[] },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/hooks/useCrossSeedRoutes", () => ({ useCrossSeedRoutes: () => mocks.routes }))
vi.mock("@/components/cross-seed/CrossSeedRouteForm", () => ({
  CrossSeedRouteForm: (props: { localWrite: boolean; draft: RouteDraft | null; onDraftChange: (draft: RouteDraft | null) => void }) => {
    mocks.routeFormProps.push(props)
    return null
  },
}))
vi.mock("@/lib/api", () => ({ api: { getCrossSeedRoute: mocks.getCrossSeedRoute, getInstances: mocks.getInstances } }))

import { HardlinkModeSettings } from "../HardlinkModeSettings"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.routes.data = []
  mocks.getCrossSeedRoute.mockResolvedValue(null)
  mocks.getInstances.mockResolvedValue([])
})

const noCapabilities: FilesystemCapabilities = { read: false, identity: false, trustedIdentity: false, write: false, content: false }

function makeInstance(hasLocalFilesystemAccess: boolean, capabilities: FilesystemCapabilities): Instance {
  return {
    id: 1,
    name: "qbit",
    host: "http://127.0.0.1:8080",
    username: "admin",
    tlsSkipVerify: false,
    hasLocalFilesystemAccess,
    filesystemMode: hasLocalFilesystemAccess ? "local" : "none",
    capabilities,
    useHardlinks: true,
    hardlinkBaseDir: "/data/links",
    hardlinkDirPreset: "flat",
    useReflinks: false,
    fallbackToRegularMode: false,
    sortOrder: 0,
    isActive: true,
    reannounceSettings: {} as Instance["reannounceSettings"],
  }
}

const remote = makeInstance(false, { ...noCapabilities, read: true, write: true })
remote.filesystemMode = "remote"

const cases = [
  { name: "a local instance", instance: makeInstance(true, { read: true, identity: true, trustedIdentity: true, write: true, content: true }), canWrite: true, canReflink: true },
  { name: "an instance without filesystem access", instance: makeInstance(false, noCapabilities), canWrite: false, canReflink: false },
  { name: "a remote instance", instance: remote, canWrite: true, canReflink: false },
]

describe("HardlinkModeSettings", () => {
  it.each(cases)("offers the link modes and saves them from the write capability for $name", async ({ instance, canWrite, canReflink }) => {
    mocks.instances.instances = [instance]
    render(<HardlinkModeSettings />)
    fireEvent.click(screen.getByText("qbit"))

    expect(screen.getByRole("radio", { name: "rules.hardlink" }).hasAttribute("disabled")).toBe(!canWrite)
    expect(screen.getByRole("radio", { name: "rules.reflink" }).hasAttribute("disabled")).toBe(!canReflink)
    expect(screen.queryByText("rules.noLocalAccess") === null).toBe(canWrite)
    expect(mocks.routeFormProps.at(-1)?.localWrite).toBe(canReflink)

    fireEvent.change(screen.getByPlaceholderText("rules.baseDirectoriesPlaceholder"), { target: { value: "/data/links2" } })
    fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))

    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(canWrite ? 1 : 0))
    if (!canWrite) {
      expect(mocks.toastError).toHaveBeenCalledWith("toast.cannotEnableMode", expect.anything())
    }
  })

  it("keeps the Save of every other instance off until the save of one lands", async () => {
    const first = cases[0].instance
    const second = { ...first, id: 2, name: "seedbox" }
    mocks.instances.instances = [first, second]
    render(<HardlinkModeSettings />)
    fireEvent.click(screen.getByText("qbit"))
    fireEvent.click(screen.getByText("seedbox"))
    const [firstDir, secondDir] = screen.getAllByPlaceholderText("rules.baseDirectoriesPlaceholder")
    fireEvent.change(firstDir, { target: { value: "/data/one" } })
    fireEvent.change(secondDir, { target: { value: "/data/two" } })

    fireEvent.click(screen.getAllByRole("button", { name: "rules.saveInstance" })[0])
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
    expect(screen.getAllByRole("button", { name: "rules.saveInstance" })[1].hasAttribute("disabled")).toBe(true)

    const [, firstSave] = mocks.instances.updateInstance.mock.calls[0]
    act(() => {
      firstSave.onSuccess()
      firstSave.onSettled()
    })
    const [secondSave] = screen.getAllByRole("button", { name: "rules.saveInstance" })
    expect(secondSave.hasAttribute("disabled")).toBe(false)
    fireEvent.click(secondSave)
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(2))
    expect(mocks.instances.updateInstance.mock.calls[1][0]).toMatchObject({ id: 2, data: { hardlinkBaseDir: "/data/two" } })
  })

  describe("on a Source instance", () => {
    const source = { ...cases[0].instance, hardlinkBaseDir: "/data/links, /data/more/" }
    const seedbox = { ...cases[0].instance, id: 2, name: "seedbox" }

    const read = {
      sourceInstanceId: 1,
      crossSeedInstanceId: 2,
      rows: [{ baseDir: "/data/links", mappedPath: "/mnt/links", routedTorrents: 4 }, { baseDir: "/data/more", mappedPath: "", routedTorrents: 7 }],
    }

    function saveBaseDirs(value: string) {
      mocks.instances.instances = [source, seedbox]
      render(<HardlinkModeSettings />)
      fireEvent.click(screen.getByText("qbit"))
      fireEvent.change(screen.getByPlaceholderText("rules.baseDirectoriesPlaceholder"), { target: { value } })
      fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))
    }

    it("asks before a save that removes a mapped base folder, with the routed torrents under it", async () => {
      mocks.translation.t = ((key: string, options?: { count?: number }) => options?.count === undefined ? key : `${key}:${options.count}`) as typeof mocks.translation.t
      mocks.getCrossSeedRoute.mockResolvedValue({
        sourceInstanceId: 1,
        crossSeedInstanceId: 2,
        rows: [{ baseDir: "/data/links", mappedPath: "/mnt/links", routedTorrents: 4 }, { baseDir: "/data/more", mappedPath: "", routedTorrents: 7 }],
      })
      try {
        saveBaseDirs("/data/more")

        await screen.findByText("routeConfirm.count:4")
        expect(screen.getByText("routeConfirm.orphanScan")).toBeTruthy()
        expect(mocks.instances.updateInstance).not.toHaveBeenCalled()

        fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))
        expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1)
        expect(mocks.instances.updateInstance.mock.calls[0][0].data.hardlinkBaseDir).toBe("/data/more")
      } finally {
        mocks.translation.t = (key: string) => key
      }
    })

    it.each(["/data/new", "/data//new"])("asks before a save that removes a base folder added after the route save (%s)", async (added) => {
      mocks.translation.t = ((key: string, options?: { count?: number }) => options?.count === undefined ? key : `${key}:${options.count}`) as typeof mocks.translation.t
      mocks.getCrossSeedRoute.mockResolvedValue({
        sourceInstanceId: 1,
        crossSeedInstanceId: 2,
        rows: [
          { baseDir: "/data/links", mappedPath: "/mnt/links", routedTorrents: 4 },
          { baseDir: "/data/more", mappedPath: "", routedTorrents: 7 },
          { baseDir: "/data/new", mappedPath: "", routedTorrents: 5 },
        ],
      })
      try {
        mocks.instances.instances = [{ ...source, hardlinkBaseDir: `/data/links, /data/more/, ${added}` }, seedbox]
        render(<HardlinkModeSettings />)
        fireEvent.click(screen.getByText("qbit"))
        fireEvent.change(screen.getByPlaceholderText("rules.baseDirectoriesPlaceholder"), { target: { value: "/data/links, /data/more" } })
        fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))

        await screen.findByText("routeConfirm.count:5")
        expect(mocks.instances.updateInstance).not.toHaveBeenCalled()
      } finally {
        mocks.translation.t = (key: string) => key
      }
    })

    it("says the count is unknown when the route read gives no count", async () => {
      mocks.getCrossSeedRoute.mockResolvedValue({
        sourceInstanceId: 1,
        crossSeedInstanceId: 2,
        rows: [{ baseDir: "/data/links", mappedPath: "/mnt/links", routedTorrents: null }, { baseDir: "/data/more", mappedPath: "", routedTorrents: null }],
      })
      saveBaseDirs("/data/more")

      await screen.findByText("routeConfirm.countUnknown")
      expect(mocks.instances.updateInstance).not.toHaveBeenCalled()
    })

    it("keeps Save changes and the form off while the route read runs, and shows the save pending until it settles", async () => {
      let answer: ((value: unknown) => void) | undefined
      mocks.getCrossSeedRoute.mockImplementation(() => new Promise(resolve => { answer = resolve }))
      saveBaseDirs("/data/more")

      expect(screen.getByRole<HTMLButtonElement>("button", { name: "rules.saveInstance" }).disabled).toBe(true)
      expect(screen.getByPlaceholderText<HTMLInputElement>("rules.baseDirectoriesPlaceholder").disabled).toBe(true)
      expect(mocks.instances.updateInstance).not.toHaveBeenCalled()
      await act(async () => answer?.(null))
      expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1)
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "rules.saveInstance" }).getAttribute("aria-busy")).toBe("true")
      act(() => mocks.instances.updateInstance.mock.calls[0][1].onSettled())
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "rules.saveInstance" }).disabled).toBe(false)
    })

    it("saves nothing and says so when the route read fails", async () => {
      mocks.getCrossSeedRoute.mockRejectedValue(new Error("boom"))
      saveBaseDirs("/data/more")

      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("routeConfirm.routeReadFailed", { description: "boom" }))
      expect(mocks.instances.updateInstance).not.toHaveBeenCalled()
      expect(screen.queryByText("routeConfirm.title")).toBeNull()
    })

    it("matches a decomposed base folder to its route row", async () => {
      const cafe = "/data/cafe\u0301"
      mocks.instances.instances = [{ ...source, hardlinkBaseDir: cafe }, seedbox]
      mocks.getCrossSeedRoute.mockResolvedValue({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: cafe.normalize("NFC"), mappedPath: "/mnt/cafe", routedTorrents: 1 }] })
      render(<HardlinkModeSettings />)
      fireEvent.click(screen.getByText("qbit"))
      fireEvent.change(screen.getByPlaceholderText("rules.baseDirectoriesPlaceholder"), { target: { value: `${cafe}, /data/new` } })
      fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))

      await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
      expect(screen.queryByText("routeConfirm.title")).toBeNull()
    })

    it("saves without a confirm when every base folder of the route stays", async () => {
      mocks.getCrossSeedRoute.mockResolvedValue(read)
      saveBaseDirs("/data/links/, /data/more, /data/new")

      await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
      expect(screen.queryByText("routeConfirm.title")).toBeNull()
    })

    it("keeps the route protection confirm locked while the instance saves and open if it fails", async () => {
      mocks.getCrossSeedRoute.mockResolvedValue(read)
      saveBaseDirs("/data/more")

      const dialog = await screen.findByRole("alertdialog")
      const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "rules.saveInstance" })
      fireEvent.click(confirm)

      await waitFor(() => expect(confirm.disabled).toBe(true))
      fireEvent.keyDown(dialog, { key: "Escape" })
      expect(screen.queryByRole("alertdialog")).not.toBeNull()

      const [, callbacks] = mocks.instances.updateInstance.mock.calls[0]
      act(() => {
        callbacks.onError(new Error("save failed"))
        callbacks.onSettled()
      })
      await waitFor(() => expect(confirm.disabled).toBe(false))
      expect(screen.queryByRole("alertdialog")).not.toBeNull()
    })

    it.each([
      {
        name: "retry sends nothing and closes when another session added a base folder to the route",
        nextRead: () => Promise.resolve({
          ...read,
          rows: [...read.rows, { baseDir: "/data/new", mappedPath: "", routedTorrents: 2 }],
        }),
        nextInstances: () => Promise.resolve([source, seedbox]),
        expectedWrites: 1,
        expectedErrorToast: "routeConfirm.routeChanged",
        expectedSuccessToast: null,
        staysOpen: false,
      },
      {
        name: "retry reports success and clears dirty state when the instance save already applied",
        nextRead: () => Promise.resolve({
          ...read,
          rows: [{ baseDir: "/data/more", mappedPath: "", routedTorrents: 7 }],
        }),
        nextInstances: () => Promise.resolve([{ ...source, hardlinkBaseDir: "/data/more" }, seedbox]),
        expectedWrites: 1,
        expectedErrorToast: null,
        expectedSuccessToast: "toast.settingsSaved",
        staysOpen: false,
      },
      {
        name: "retry sends nothing and stays open when the route re-read fails",
        nextRead: () => Promise.reject(new Error("boom")),
        nextInstances: () => Promise.resolve([source, seedbox]),
        expectedWrites: 1,
        expectedErrorToast: "routeConfirm.routeReadFailed",
        expectedSuccessToast: null,
        staysOpen: true,
      },
      {
        name: "retry saves when the route has not changed",
        nextRead: () => Promise.resolve(read),
        nextInstances: () => Promise.resolve([source, seedbox]),
        expectedWrites: 2,
        expectedErrorToast: null,
        expectedSuccessToast: "toast.settingsSaved",
        staysOpen: false,
      },
    ])("$name", async ({ nextRead, nextInstances, expectedWrites, expectedErrorToast, expectedSuccessToast, staysOpen }) => {
      mocks.getCrossSeedRoute.mockResolvedValue(read)
      saveBaseDirs("/data/more")

      const dialog = await screen.findByRole("alertdialog")
      const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "rules.saveInstance" })
      fireEvent.click(confirm)
      await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))

      const [, firstCallbacks] = mocks.instances.updateInstance.mock.calls[0]
      act(() => {
        firstCallbacks.onError(new Error("save failed"))
        firstCallbacks.onSettled()
      })
      await waitFor(() => expect(confirm.disabled).toBe(false))
      mocks.toastError.mockClear()
      mocks.toastSuccess.mockClear()

      mocks.getCrossSeedRoute.mockImplementation(nextRead)
      mocks.getInstances.mockImplementation(nextInstances)
      fireEvent.click(confirm)

      if (expectedWrites === 2) {
        await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(2))
        const [, secondCallbacks] = mocks.instances.updateInstance.mock.calls[1]
        act(() => {
          secondCallbacks.onSuccess()
          secondCallbacks.onSettled()
        })
      }
      if (expectedErrorToast) {
        await waitFor(() => expect(mocks.toastError.mock.calls.some(([message]) => message === expectedErrorToast)).toBe(true))
      }
      if (expectedSuccessToast) {
        await waitFor(() => expect(mocks.toastSuccess.mock.calls.some(([message]) => message === expectedSuccessToast)).toBe(true))
        expect(mocks.toastError).not.toHaveBeenCalled()
        expect(screen.queryByText("form.unsavedShort")).toBeNull()
      }
      if (staysOpen) {
        await waitFor(() => expect(confirm.disabled).toBe(false))
        expect(screen.queryByRole("alertdialog")).not.toBeNull()
      } else {
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
      }
      expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(expectedWrites)
    })
  })

  describe("on a Cross-seed instance", () => {
    const local: FilesystemCapabilities = { read: true, identity: true, trustedIdentity: true, write: true, content: true }
    const seedbox = { ...makeInstance(true, local), id: 2, name: "seedbox" }
    const library = makeInstance(true, local)

    it("names the Cross-seed instance on the header of its Source, and the Source on the header of the Cross-seed instance", () => {
      mocks.translation.t = ((key: string, options?: { name?: string; names?: string }) => options?.name ?? options?.names ? `${key}:${options.name ?? options.names}` : key) as typeof mocks.translation.t
      mocks.instances.instances = [library, seedbox]
      mocks.routes.data = [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] }]
      try {
        render(<HardlinkModeSettings />)

        const headerOf = (name: string) => screen.getByText(name).closest("button")
        expect(headerOf("qbit")?.textContent).toContain("routeForm.routesTo:seedbox")
        expect(headerOf("seedbox")?.textContent).toContain("routeForm.receivesFrom:qbit")
      } finally {
        mocks.translation.t = (key: string) => key
      }
    })
  })

  it("marks an instance Unsaved while its route has an edit, and keeps the edit when the instance folds", () => {
    mocks.instances.instances = [cases[0].instance]
    const unsaved = createRef<UnsavedHandle>()
    render(<HardlinkModeSettings unsavedRef={unsaved} />)
    fireEvent.click(screen.getByText("qbit"))

    expect(unsaved.current?.dirty()).toBe(false)
    act(() => mocks.routeFormProps.at(-1)?.onDraftChange({ crossSeedInstanceId: 2, paths: {} }))
    expect(screen.getByText("form.unsavedShort")).toBeTruthy()
    expect(unsaved.current?.dirty()).toBe(true)

    fireEvent.click(screen.getByText("qbit"))
    fireEvent.click(screen.getByText("qbit"))
    expect(mocks.routeFormProps.at(-1)?.draft).toEqual({ crossSeedInstanceId: 2, paths: {} })

    act(() => mocks.routeFormProps.at(-1)?.onDraftChange(null))
    expect(screen.queryByText("form.unsavedShort")).toBeNull()
    expect(unsaved.current?.dirty()).toBe(false)
  })
})
