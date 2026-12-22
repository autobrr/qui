/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("./SupportDialog", () => ({
  SupportDialog: ({ open }: { open: boolean }) => open ? <div role="dialog" /> : <div data-testid="closed-support-dialog" />,
}))

import { LazySupportDialogRoot } from "./LazySupportDialogRoot"
import { openSupport, setSupportOpen } from "./open"

afterEach(() => {
  cleanup()
  setSupportOpen(false)
})

it("opens the support dialog in the same render as the click, once the app has started", async () => {
  render(<LazySupportDialogRoot />)
  await screen.findByTestId("closed-support-dialog")

  act(() => openSupport(null))

  expect(screen.getByRole("dialog")).toBeTruthy()
})
