/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import "@/i18n"

import { RestoreProgressStatus } from "./RestoreProgressStatus"

describe("RestoreProgressStatus", () => {
  it("counts the torrent steps done and fills the bar to match", () => {
    render(<RestoreProgressStatus progress={{ runId: 4, stage: "torrents", done: 140, total: 400 }} />)

    expect(screen.getByText("Restoring torrents: 140 of 400")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("35")
  })

  it("names the stage before the torrents, with a bar that only pulses", () => {
    render(<RestoreProgressStatus progress={{ runId: 4, stage: "planning", done: 0, total: 0 }} />)

    expect(screen.getByText("Comparing the backup with qBittorrent…")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull()
  })
})
