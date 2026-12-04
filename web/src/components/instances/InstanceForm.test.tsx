/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Instance } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: { createInstance: vi.fn(), updateInstance: vi.fn(), isCreating: false, isUpdating: false },
  incognito: [false, vi.fn()],
  translation: { t: (key: string) => key },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/lib/incognito", () => ({ useIncognitoMode: () => mocks.incognito }))

import { InstanceForm } from "./InstanceForm"
import { instanceCapabilitiesQuery } from "@/hooks/useInstanceCapabilities"
import { InstanceSettingsPanel } from "./preferences/InstanceSettingsPanel"
import { preferenceViewKey } from "./preferences/preferenceView"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const instance = {
  id: 7,
  name: "Seedbox",
  host: "http://seedbox.example:8080",
  username: "admin",
  tlsSkipVerify: false,
  hasLocalFilesystemAccess: false,
  capabilities: { read: false, identity: false, trustedIdentity: false, write: false, content: false },
  filesystemMode: "none",
  useHardlinks: false,
  hardlinkBaseDir: "",
  hardlinkDirPreset: "flat",
  useReflinks: false,
  fallbackToRegularMode: false,
  sortOrder: 0,
  isActive: true,
  reannounceSettings: {
    enabled: false, initialWaitSeconds: 0, reannounceIntervalSeconds: 0, maxAgeSeconds: 0, maxRetries: 0, aggressive: false, monitorAll: false,
  } as Instance["reannounceSettings"],
} as Instance

function renderPanel(panelInstance: Instance, queryClient = new QueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <InstanceSettingsPanel instance={panelInstance} />
    </QueryClientProvider>
  )
}

function saveChanges() {
  fireEvent.click(screen.getByText("preferences.common.saveChanges"))
}

describe("InstanceForm", () => {
  it("points a new instance at the SSH tab, and an existing one not", () => {
    const { unmount } = render(<InstanceForm open onOpenChange={vi.fn()} onSuccess={vi.fn()} />)
    expect(screen.getByText("form.sshAfterSave")).not.toBeNull()
    unmount()

    renderPanel(instance)
    expect(screen.queryByText("form.sshAfterSave")).toBeNull()
  })

  it("keeps the saved basic auth password when its box was emptied and the options folded", async () => {
    mocks.instances.updateInstance.mockClear()
    renderPanel({ ...instance, basicUsername: "proxy" })
    fireEvent.focus(document.querySelector("input[placeholder='form.placeholders.basicAuthPassword']") as HTMLInputElement)
    fireEvent.click(screen.getByText("form.advancedConnection"))
    expect(screen.getByText("form.advancedConnection").getAttribute("aria-expanded")).toBe("false")

    saveChanges()

    await waitFor(() => expect(screen.getByText("form.validation.basicAuthPasswordRequired")).not.toBeNull())
    expect(mocks.instances.updateInstance).not.toHaveBeenCalled()

    fireEvent.change(document.querySelector("input[placeholder='form.placeholders.basicAuthPassword']") as HTMLInputElement, { target: { value: "replacement" } })
    fireEvent.click(screen.getByText("form.advancedConnection"))
    saveChanges()
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenLastCalledWith(
      { id: 7, data: expect.objectContaining({ basicPassword: "replacement" }) }, expect.anything()))
  })

  it("shows the worked-out peer address as a placeholder and never saves it", async () => {
    const { unmount } = render(<InstanceForm open onOpenChange={vi.fn()} onSuccess={vi.fn()} />)
    expect(screen.getByText("form.labels.username")).not.toBeNull()
    expect(screen.getByText("form.labels.password")).not.toBeNull()
    expect(screen.queryByText("form.labels.skipTlsVerification")).toBeNull()
    expect(screen.queryByText("form.labels.httpBasicAuth")).toBeNull()
    fireEvent.click(screen.getByText("form.advancedConnection"))
    expect(screen.getByText("form.labels.skipTlsVerification")).not.toBeNull()
    expect(screen.getByText("form.labels.httpBasicAuth")).not.toBeNull()
    expect(screen.queryByText("publicPeerAddress.label")).toBeNull()
    unmount()

    renderPanel({ ...instance, publicPeerAddress: "", resolvedPublicPeerAddress: "203.0.113.7:51413" })
    fireEvent.click(screen.getByText("form.advancedConnection"))
    const field = screen.getByPlaceholderText("203.0.113.7:51413") as HTMLInputElement
    expect(field.value).toBe("")

    saveChanges()
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenLastCalledWith(
      { id: 7, data: expect.objectContaining({ publicPeerAddress: "" }) }, expect.anything()))

    fireEvent.change(field, { target: { value: "seedbox.example.org:6881" } })
    saveChanges()
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenLastCalledWith(
      { id: 7, data: expect.objectContaining({ publicPeerAddress: "seedbox.example.org:6881" }) }, expect.anything()))
  })

  it("loads the qBittorrent settings and capabilities again after a save that changes the URL, and not after a rename", async () => {
    const queryClient = new QueryClient()
    const cached = [preferenceViewKey(7), instanceCapabilitiesQuery(7).queryKey]
    for (const key of cached) queryClient.setQueryData(key, {})
    const invalidated = () => cached.map(key => queryClient.getQueryState(key)?.isInvalidated)
    const answer = (variables: { data: Partial<Instance> }, callbacks: { onSuccess: (saved: Instance) => void }) => callbacks.onSuccess({ ...instance, ...variables.data })
    mocks.instances.updateInstance.mockReset()
    mocks.instances.updateInstance.mockImplementationOnce(answer).mockImplementationOnce(answer)
    renderPanel(instance, queryClient)

    fireEvent.change(screen.getByDisplayValue("Seedbox"), { target: { value: "Seedbox 2" } })
    saveChanges()
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(1))
    expect(invalidated()).toEqual([false, false])

    fireEvent.change(screen.getByDisplayValue("http://seedbox.example:8080"), { target: { value: "http://other.example:8080" } })
    saveChanges()
    await waitFor(() => expect(mocks.instances.updateInstance).toHaveBeenCalledTimes(2))
    expect(invalidated()).toEqual([true, true])
  })

  it("hides the peer address and the worked-out one in incognito mode, like the URL", () => {
    mocks.incognito[0] = true
    try {
      const { unmount } = renderPanel({ ...instance, publicPeerAddress: "198.51.100.4:6881" })
      expect(screen.getByDisplayValue("198.51.100.4:6881").className).toContain("blur-sm")
      unmount()

      renderPanel({ ...instance, publicPeerAddress: "", resolvedPublicPeerAddress: "203.0.113.7:51413" })
      fireEvent.click(screen.getByText("form.advancedConnection"))
      expect(screen.getByPlaceholderText("203.0.113.7:51413").className).toContain("blur-sm")
    } finally {
      mocks.incognito[0] = false
    }
  })
})
