/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useIncognito } from "@/lib/incognito"
import type { CrossSeedRoute, FilesystemCapabilities, Instance } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: { instances: [] as Instance[], updateInstance: vi.fn(), isUpdating: false },
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  getCrossSeedRoute: vi.fn().mockResolvedValue(null),
  routes: { data: [] as CrossSeedRoute[] },
  incognito: { on: false },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/hooks/useCrossSeedRoutes", () => ({ useCrossSeedRoutes: () => mocks.routes }))
vi.mock("@/components/cross-seed/CrossSeedRouteForm", () => ({ CrossSeedRouteForm: () => null }))
vi.mock("@/lib/api", () => ({ api: { getCrossSeedRoute: mocks.getCrossSeedRoute } }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [mocks.incognito.on, () => {}] }))

import { HardlinkModeSettings } from "../HardlinkModeSettings"

const fullCapabilities: FilesystemCapabilities = { read: true, identity: true, trustedIdentity: true, write: true, content: true }

function makeInstance(hardlinkBaseDir: string): Instance {
  return {
    id: 1,
    name: "qbit",
    host: "http://127.0.0.1:8080",
    username: "admin",
    tlsSkipVerify: false,
    hasLocalFilesystemAccess: true,
    filesystemMode: "local",
    capabilities: fullCapabilities,
    useHardlinks: true,
    hardlinkBaseDir,
    hardlinkDirPreset: "flat",
    useReflinks: false,
    fallbackToRegularMode: false,
    sortOrder: 0,
    isActive: true,
    reannounceSettings: {} as Instance["reannounceSettings"],
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.incognito.on = false
  mocks.routes.data = []
  mocks.getCrossSeedRoute.mockResolvedValue(null)
})

describe("HardlinkModeSettings incognito", () => {
  it("masks Base directories in incognito mode and keeps the real path on a save without editing it", async () => {
    mocks.incognito.on = true
    const first = "/srv/planted-secret/links"
    const second = "/srv/planted-secret/extra"
    const fake = renderHook(() => useIncognito()).result.current
    mocks.instances.instances = [makeInstance(`${first}, ${second}`)]

    render(<HardlinkModeSettings />)
    fireEvent.click(screen.getByText("qbit"))

    const input = screen.getByLabelText("rules.baseDirectories") as HTMLInputElement
    expect(input.value).toBe("")
    expect(input.placeholder).toBe(`${fake.savePath(first)}, ${fake.savePath(second)}`)
    expect(document.body.innerHTML).not.toContain("planted-secret")

    fireEvent.click(screen.getByRole("checkbox", { name: "rules.fallbackToRegular" }))
    fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))

    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
    expect(mocks.instances.updateInstance.mock.calls[0][0].data).toMatchObject({
      hardlinkBaseDir: `${first}, ${second}`,
      fallbackToRegularMode: true,
    })
  })

  it("hides base folders in a rejected route change", async () => {
    mocks.incognito.on = true
    mocks.instances.instances = [makeInstance("/private-source")]
    mocks.getCrossSeedRoute.mockResolvedValue({
      sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/private-source", mappedPath: "/target" }],
    })
    render(<HardlinkModeSettings />)
    fireEvent.click(screen.getByText("qbit"))
    fireEvent.change(screen.getByLabelText("rules.baseDirectories"), { target: { value: "/private-source, /target/child" } })
    fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
    const [, callbacks] = mocks.instances.updateInstance.mock.calls[0]
    act(() => callbacks.onError(new Error("/private-source and /target/child map to nested folders")))
    const message = render(<>{mocks.toastError.mock.lastCall?.[1].description}</>)
    expect(message.container.textContent).toBe("transfers:incognitoHidden")
  })

  it("lets the user edit Base directories in incognito mode, saves the typed path, and masks it again after saving", async () => {
    mocks.incognito.on = true
    const planted = "/srv/planted-secret/links"
    const typed = "/srv/typed-links"
    const fake = renderHook(() => useIncognito()).result.current
    mocks.instances.instances = [makeInstance(planted)]

    render(<HardlinkModeSettings />)
    fireEvent.click(screen.getByText("qbit"))

    const input = screen.getByLabelText("rules.baseDirectories") as HTMLInputElement
    expect(input.placeholder).toBe(fake.savePath(planted))
    expect(document.body.innerHTML).not.toContain("planted-secret")

    fireEvent.change(input, { target: { value: typed } })
    expect(input.value).toBe(typed)

    fireEvent.click(screen.getByRole("button", { name: "rules.saveInstance" }))
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
    expect(mocks.instances.updateInstance.mock.calls[0][0].data.hardlinkBaseDir).toBe(typed)
    expect(input.disabled).toBe(true)

    const [, callbacks] = mocks.instances.updateInstance.mock.calls[0]
    act(() => {
      callbacks.onSuccess()
      callbacks.onSettled()
    })
    expect(input.disabled).toBe(false)
    expect(input.value).toBe("")
    expect(input.placeholder).toBe(fake.savePath(typed))
    expect(document.body.innerHTML).not.toContain(typed)
  })
})
