/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { RestoreConfirmDialog } from "./RestoreConfirmDialog"

const torrents = { added: 2, updated: 1, deleted: 3 }

describe("RestoreConfirmDialog", () => {
  it("names the torrents that Complete mode removes, and restores on confirm", () => {
    const onConfirm = vi.fn()
    render(<RestoreConfirmDialog open onOpenChange={() => {}} mode="complete" torrents={torrents} onConfirm={onConfirm} />)

    expect(screen.getByText("backups.restore.confirm.completeDeletes")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.confirm.action" }))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it("leaves out the removal warning in Incremental mode", () => {
    render(<RestoreConfirmDialog open onOpenChange={() => {}} mode="incremental" torrents={torrents} onConfirm={() => {}} />)

    expect(screen.queryByText("backups.restore.confirm.completeDeletes")).toBeNull()
  })
})
