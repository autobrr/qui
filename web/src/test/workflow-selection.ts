/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, screen, waitFor, type RenderResult } from "@testing-library/react"
import { expect, it } from "vitest"

import type { AutomationInput, InstanceSelection } from "@/types"

interface Requests {
  saves: AutomationInput[]
  dryRuns: number[]
  regexChecks: number[]
}

type Open = (selection?: InstanceSelection, options?: { enabled?: boolean; active?: boolean }) => RenderResult

export function testGlobalSelection(mocks: Requests, open: Open) {
  it("saves an empty Only selection disabled, reopens it and restores just the chosen preview target", async () => {
    const editor = open()
    const mode = await screen.findByRole("combobox", { name: "Instances" })
    expect(mode.textContent).toBe("All instances")
    fireEvent.keyDown(mode, { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "Only selected" }), { key: "Enter" })
    expect(screen.getByRole("combobox", { name: "Preview on" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("switch", { name: "Enabled" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Dry-run now" }).hasAttribute("disabled")).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves).toHaveLength(1))
    expect(mocks.saves[0]).toMatchObject({ enabled: false, instanceSelection: { mode: "only", instances: [] } })
    editor.unmount()

    open(mocks.saves[0].instanceSelection)
    fireEvent.click(await screen.findByRole("checkbox", { name: "spare" }))
    expect(screen.getByRole("combobox", { name: "Preview on" }).textContent).toBe("spare")
    fireEvent.click(screen.getByRole("button", { name: "Dry-run now" }))
    await waitFor(() => expect(mocks.dryRuns).toEqual([2]))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves[1]?.instanceSelection).toEqual({ mode: "only", instances: [{ key: "2", name: "spare" }] }))
  })

  it("saves an enabled rule without a preview when its only instance is inactive", async () => {
    const instanceSelection = { mode: "only" as const, instances: [{ key: "1", name: "main" }] }
    open(instanceSelection, { enabled: true, active: false })
    await screen.findByRole("checkbox", { name: /main/ })
    expect(screen.getByRole("combobox", { name: "Preview on" }).hasAttribute("disabled")).toBe(true)
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Inactive" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saves[0]).toMatchObject({ name: "Inactive", enabled: true, instanceSelection }))
    expect(mocks.regexChecks).toEqual([])
  })
}
