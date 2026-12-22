/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { setSupportOpen, useSupportOpen, useSupportReminderDays } from "./open"
import { SupportButton } from "./SupportButton"

const view = vi.hoisted(() => ({ wide: true }))
const reminder = vi.hoisted(() => ({ due: false, days: 412, shortcutHidden: false }))
const answerReminder = vi.hoisted(() => vi.fn())

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => view.wide }))
vi.mock("@/hooks/useLicense", () => ({ useHasPremiumAccess: () => ({ isSupporter: false }) }))
vi.mock("./reminder", () => ({ answerReminder, notNow: vi.fn(), useSupportReminder: () => reminder }))
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setSupportOpen(false)
  view.wide = true
  reminder.due = false
  reminder.shortcutHidden = false
})

function OpenProbe() {
  const open = useSupportOpen()
  const days = useSupportReminderDays()
  return open ? <p>{`dialog open ${days ?? "without days"}`}</p> : null
}

const renderButton = () => render(<TooltipProvider><SupportButton /><OpenProbe /></TooltipProvider>)

describe("SupportButton", () => {
  it("shows nothing while the shortcut is hidden, also when the reminder is due", () => {
    reminder.shortcutHidden = true
    reminder.due = true
    const { container } = renderButton()

    expect(container.childElementCount).toBe(0)
  })

  it("grows into the reminder pill on a wide header", () => {
    reminder.due = true
    renderButton()

    expect(screen.getByLabelText("support.reminder.notNow")).not.toBeNull()
  })

  it("stays a heart on a narrow header, where the row above the page has the reminder", () => {
    reminder.due = true
    view.wide = false
    renderButton()

    expect(screen.getByLabelText("support.title")).not.toBeNull()
    expect(screen.queryByLabelText("support.reminder.notNow")).toBeNull()
  })

  it("answers a due reminder when the pill opens the dialog", () => {
    reminder.due = true
    renderButton()

    fireEvent.click(screen.getByText("support.reminder.title"))

    expect(answerReminder).toHaveBeenCalledTimes(1)
    expect(screen.getByText("dialog open 412")).not.toBeNull()
  })

  it("answers a due reminder when the heart opens the dialog", () => {
    reminder.due = true
    view.wide = false
    renderButton()

    fireEvent.click(screen.getByLabelText("support.title"))

    expect(answerReminder).toHaveBeenCalledTimes(1)
    expect(screen.getByText("dialog open 412")).not.toBeNull()
  })

  it("leaves the reminder alone when the heart opens the dialog before the reminder is due", () => {
    renderButton()

    fireEvent.click(screen.getByLabelText("support.title"))

    expect(answerReminder).not.toHaveBeenCalled()
    expect(screen.getByText("dialog open without days")).not.toBeNull()
  })
})
