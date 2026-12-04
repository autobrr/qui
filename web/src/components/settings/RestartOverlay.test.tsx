/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { RestartOverlay } from "./RestartOverlay"

const i18n = vi.hoisted(() => ({ t: (key: string) => key }))
vi.mock("react-i18next", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-i18next")>()), useTranslation: () => i18n }))

describe("RestartOverlay", () => {
  it("shows the title and detail of the caller while qui restarts", () => {
    render(<RestartOverlay state="restarting" title="Shrinking the database…" detail="This can take a few minutes." />)

    expect(screen.getByText("Shrinking the database…")).toBeTruthy()
    expect(screen.getByText("This can take a few minutes.")).toBeTruthy()
    expect(screen.queryByText("application.restart.overlay.restartingTitle")).toBeNull()
  })

  it("keeps the title of the caller while qui is down, and its own text once qui is back", () => {
    const { rerender } = render(<RestartOverlay state="waiting" title="Shrinking the database…" detail="This can take a few minutes." />)
    expect(screen.getByText("Shrinking the database…")).toBeTruthy()
    expect(screen.getByText("application.restart.overlay.waitingDetail")).toBeTruthy()

    rerender(<RestartOverlay state="reloading" title="Shrinking the database…" detail="This can take a few minutes." />)
    expect(screen.getByText("application.restart.overlay.reloadingTitle")).toBeTruthy()
    expect(screen.queryByText("Shrinking the database…")).toBeNull()
  })

  it("keeps the title of the caller and shows its own slow text when the step runs long", () => {
    render(<RestartOverlay state="slow" title="Shrinking the database…" detail="This can take a few minutes." slowDetail="A large database can take several minutes." />)

    expect(screen.getByText("Shrinking the database…")).toBeTruthy()
    expect(screen.getByText("A large database can take several minutes.")).toBeTruthy()
    expect(screen.queryByText("application.restart.overlay.slowTitle")).toBeNull()
    expect(screen.queryByText("application.restart.overlay.slowDetail")).toBeNull()
  })

  it("tells the user to check the logs when a restart runs long", () => {
    render(<RestartOverlay state="slow" />)

    expect(screen.getByText("application.restart.overlay.slowTitle")).toBeTruthy()
    expect(screen.getByText("application.restart.overlay.slowDetail")).toBeTruthy()
  })
})
