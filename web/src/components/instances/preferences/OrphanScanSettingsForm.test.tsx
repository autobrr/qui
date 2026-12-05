/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { TooltipProvider } from "@/components/ui/tooltip"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

const { settingsQuery, mutation } = vi.hoisted(() => ({
  settingsQuery: {
    isLoading: false,
    isError: false,
    data: {
      enabled: true,
      gracePeriodMinutes: 10,
      scanIntervalHours: 24,
      previewSort: "size_desc",
      maxFilesPerRun: 1000,
      ignorePaths: [],
      autoCleanupEnabled: false,
      autoCleanupMaxFiles: 100,
    },
  },
  mutation: { mutate: vi.fn(), isPending: false },
}))

vi.mock("@/hooks/useOrphanScan", () => ({
  useOrphanScanSettings: () => settingsQuery,
  useUpdateOrphanScanSettings: () => mutation,
}))

import { OrphanScanSettingsForm } from "@/components/instances/preferences/OrphanScanSettingsForm"

const savedSettings = settingsQuery.data

afterEach(() => {
  settingsQuery.data = savedSettings
  mutation.isPending = false
  mutation.mutate.mockClear()
  cleanup()
  vi.unstubAllGlobals()
})

function formTree(isRemote: boolean, hasIdentity = false) {
  return (
    <TooltipProvider>
      <OrphanScanSettingsForm instanceId={1} isRemote={isRemote} hasIdentity={hasIdentity} />
    </TooltipProvider>
  )
}

function renderForm(isRemote: boolean, hasIdentity = false) {
  return render(formTree(isRemote, hasIdentity))
}

it.each([
  { hasIdentity: false, shown: true },
  { hasIdentity: true, shown: false },
])("says a second path can be listed only when the remote instance has no identity ($hasIdentity)", ({ hasIdentity, shown }) => {
  const { container } = renderForm(true, hasIdentity)

  expect(container.textContent?.includes("preferences.orphanScanOverview.remoteNoIdentity")).toBe(shown)
  expect(container.textContent).toContain("preferences.orphanScanOverview.remoteLimits")
})

it("shows no remote note for a local instance", () => {
  const { container } = renderForm(false)

  expect(container.textContent).not.toContain("preferences.orphanScanOverview.remoteLimits")
})

it("keeps an edit until the saved settings change, then shows the saved ones", () => {
  const { rerender } = renderForm(false)
  const gracePeriod = () => screen.getByLabelText<HTMLInputElement>("preferences.orphanScanSettings.gracePeriod")

  expect(gracePeriod().value).toBe("10")

  fireEvent.change(gracePeriod(), { target: { value: "20" } })
  rerender(formTree(false))
  expect(gracePeriod().value).toBe("20")

  settingsQuery.data = { ...savedSettings, gracePeriodMinutes: 45 }
  rerender(formTree(false))
  expect(gracePeriod().value).toBe("45")
})

it("keeps Save off until the user acknowledges a newly turned on auto-cleanup", () => {
  const { container } = renderForm(false)
  const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "preferences.orphanScan.saveChanges" })
  expect(save().disabled).toBe(false)

  fireEvent.click(screen.getByRole("switch", { name: "preferences.orphanScanSettings.autoCleanupLabel" }))
  expect(save().disabled).toBe(true)

  const form = container.querySelector("form")
  if (!form) throw new Error("no form")
  fireEvent.submit(form)
  expect(mutation.mutate).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole("checkbox", { name: "preferences.orphanScanSettings.autoDeleteAcknowledge" }))
  expect(save().disabled).toBe(false)
  fireEvent.click(save())
  expect(mutation.mutate).toHaveBeenCalledWith(expect.objectContaining({ autoCleanupEnabled: true }), expect.anything())
})

it("keeps the Enabled switch off while a save waits, so the save cannot drop a flip", () => {
  const { rerender } = renderForm(false)
  const enabled = () => screen.getByRole<HTMLButtonElement>("switch", { name: "preferences.orphanScanSettings.enabled" })
  expect(enabled().disabled).toBe(false)

  mutation.isPending = true
  rerender(formTree(false))

  expect(enabled().disabled).toBe(true)
})
