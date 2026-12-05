/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import "@/i18n"
import { AppShellSkeleton } from "./AppShellSkeleton"

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const copyright = `${new Date().getFullYear()} autobrr`

it("shows the footer text of the sidebar while the app starts", () => {
  render(<AppShellSkeleton />)

  expect(screen.getByText(/^Version /)).toBeTruthy()
  expect(screen.getByText(copyright)).toBeTruthy()
})

it("leaves the sidebar out when the last visit hid it", () => {
  localStorage.setItem("qui-sidebar-hidden", "true")

  render(<AppShellSkeleton />)

  expect(screen.queryByText(copyright)).toBeNull()
})

it("leaves the footer text out when the last visit showed the sidebar as icons", () => {
  localStorage.setItem("qui-sidebar-icon-only", "true")

  render(<AppShellSkeleton />)

  expect(screen.queryByText(copyright)).toBeNull()
})
