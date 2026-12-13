/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const access = vi.hoisted(() => ({ hasPremiumAccess: false, isSupporter: false }))
const licenses = vi.hoisted(() => ({
  data: [] as Array<{ licenseKey: string; status: string; productName: string }> | undefined,
}))
const activation = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }))
const deletion = vi.hoisted(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(() => Promise.resolve()), isPending: false }))

vi.mock("@/hooks/useLicense", () => ({
  useActivateLicense: () => activation,
  useDeleteLicense: () => deletion,
  useHasPremiumAccess: () => access,
  useLicenseDetails: () => licenses,
}))

const reminder = vi.hoisted(() => ({ due: false, days: 0, settled: true, isSupporter: false, shortcutHidden: false, reminderOff: false }))
const answerReminder = vi.hoisted(() => vi.fn())
vi.mock("@/components/support/reminder", () => ({
  answerReminder,
  hideShortcut: vi.fn(),
  turnOffReminder: vi.fn(),
  useSupportReminder: () => reminder,
}))

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { price?: string; count?: number }) =>
      options?.price ? `${key} ${options.price}` : options?.count !== undefined ? `${key} ${options.count}` : key,
  }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}))

import { openSupport, setSupportOpen } from "@/components/support/open"
import { SupportDialog } from "@/components/support/SupportDialog"
import { DODO_CUSTOMER_PORTAL_URL, DODO_LIFETIME_PLANS, DODO_SUPPORTER_PLANS } from "@/lib/dodo-constants"
import { stubPhone } from "@/test/stubPhone"

const checkoutHref = () => screen.getByText("support.checkout").closest("a")?.getAttribute("href")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  access.hasPremiumAccess = false
  access.isSupporter = false
  licenses.data = []
  activation.isPending = false
  reminder.due = false
  setSupportOpen(false)
})

describe("SupportDialog", () => {
  it("sends each plan to its own checkout", () => {
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(checkoutHref()).toBe(DODO_SUPPORTER_PLANS[0].url)

    fireEvent.click(screen.getByText(`support.plans.yearly ${DODO_SUPPORTER_PLANS[1].price}`))
    expect(checkoutHref()).toBe(DODO_SUPPORTER_PLANS[1].url)

    for (const plan of DODO_LIFETIME_PLANS) {
      fireEvent.click(screen.getByText(`support.plans.once ${plan.price}`))
      expect(checkoutHref()).toBe(plan.url)
    }

    fireEvent.click(screen.getByText("support.plans.license $9.99"))
    expect(checkoutHref()).toContain("redirect_url=")
  })

  it("does not offer the theme license to a server that has it", () => {
    access.hasPremiumAccess = true
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(screen.getByText("support.licensed")).not.toBeNull()
    expect(screen.queryByText("support.plans.license $9.99")).toBeNull()
    expect(checkoutHref()).toBe(DODO_SUPPORTER_PLANS[0].url)
  })

  it("does not offer the theme license to a server whose stored license is not valid", () => {
    licenses.data = [{ licenseKey: "KEY-1", status: "invalid", productName: "premium-access" }]
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(screen.queryByText("support.plans.license $9.99")).toBeNull()
  })

  it("keeps the theme license checkout closed until the license list loads", () => {
    licenses.data = undefined
    const { rerender } = render(<SupportDialog open onOpenChange={() => {}} />)
    fireEvent.click(screen.getByText("support.plans.license $9.99"))

    expect(checkoutHref()).toBeNull()

    licenses.data = []
    rerender(<SupportDialog open onOpenChange={() => {}} />)

    expect(checkoutHref()).toContain("redirect_url=")
  })

  it("goes back to a yearly plan when the picked theme license goes away", () => {
    const { rerender } = render(<SupportDialog open onOpenChange={() => {}} />)
    fireEvent.click(screen.getByText("support.plans.license $9.99"))

    licenses.data = [{ licenseKey: "KEY-1", status: "invalid", productName: "premium-access" }]
    rerender(<SupportDialog open onOpenChange={() => {}} />)

    expect(checkoutHref()).toBe(DODO_SUPPORTER_PLANS[0].url)
  })

  it("asks for the supporter key after the checkout opens, and activates the key", () => {
    const { rerender } = render(<SupportDialog open onOpenChange={() => {}} />)

    fireEvent.click(screen.getByText("support.checkout"))
    fireEvent.change(screen.getByLabelText("support.key.label"), { target: { value: "  KEY-1  " } })
    fireEvent.click(screen.getByText("support.key.submit"))

    expect(activation.mutate.mock.calls[0][0]).toBe("KEY-1")

    activation.isPending = true
    rerender(<SupportDialog open onOpenChange={() => {}} />)

    expect(screen.getByText("support.key.back").closest("button")?.disabled).toBe(true)
  })

  it("gives a supporter on a phone one close button, which closes the drawer", () => {
    stubPhone("upright")
    access.isSupporter = true
    const onOpenChange = vi.fn()
    render(<SupportDialog open onOpenChange={onOpenChange} />)

    const close = screen.getAllByRole("button", { name: "actions.close" })
    expect(close).toHaveLength(1)
    fireEvent.click(close[0])
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("thanks a supporter, and offers no plan", async () => {
    access.hasPremiumAccess = true
    access.isSupporter = true
    licenses.data = [{ licenseKey: "KEY-1", status: "active", productName: "supporter" }]
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(screen.getByText("support.supporter.manage").closest("a")?.getAttribute("href")).toBe(DODO_CUSTOMER_PORTAL_URL)
    expect(screen.queryByText("support.checkout")).toBeNull()

    fireEvent.click(screen.getByText("support.removeKey"))
    expect(deletion.mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "support.removeKeyConfirm.confirm" }))
    expect(deletion.mutateAsync).toHaveBeenCalledWith("KEY-1")
  })

  it("lets a supporter with a key that is not valid fix the payment or remove the key", async () => {
    licenses.data = [{ licenseKey: "KEY-1", status: "invalid", productName: "supporter" }]
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(screen.getByText("support.checkout")).not.toBeNull()
    expect(screen.getByText("support.supporter.manage").closest("a")?.getAttribute("href")).toBe(DODO_CUSTOMER_PORTAL_URL)
    fireEvent.click(screen.getByText("support.removeKey"))
    expect(deletion.mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "support.removeKeyConfirm.confirm" }))
    expect(deletion.mutateAsync).toHaveBeenCalledWith("KEY-1")
  })

  it("lets the user remove a supporter key that is offline", async () => {
    licenses.data = [{ licenseKey: "KEY-1", status: "offline", productName: "supporter" }]
    render(<SupportDialog open onOpenChange={() => {}} />)

    fireEvent.click(screen.getByText("support.removeKey"))
    expect(deletion.mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole("button", { name: "support.removeKeyConfirm.confirm" }))
    expect(deletion.mutateAsync).toHaveBeenCalledWith("KEY-1")
  })

  it("answers a due reminder on open, and keeps the day count for that open", () => {
    openSupport(412)
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(answerReminder).toHaveBeenCalledTimes(1)
    expect(screen.getByText("support.reminder.serverDays 412")).not.toBeNull()
  })

  it("leaves the reminder alone on an open while it is not due", () => {
    openSupport(null)
    render(<SupportDialog open onOpenChange={() => {}} />)

    expect(answerReminder).not.toHaveBeenCalled()
    expect(screen.queryByText(/support\.reminder\.serverDays/)).toBeNull()
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, renders Support as a %s with one close button", (screenKind, expected) => {
    stubPhone(screenKind)
    render(<SupportDialog open onOpenChange={() => {}} />)

    const panel = screen.getByRole("dialog")
    expect(panel.hasAttribute("data-vaul-drawer")).toBe(expected === "drawer")
    if (expected === "dialog") expect(panel.getAttribute("data-slot")).toBe("dialog-content")
    expect(screen.getAllByRole("button", { name: "actions.close" })).toHaveLength(1)
  })

  it.each(["upright", "tablet"] as const)("on a %s screen, hands off Support to Remove key confirmation without stacking panels and restores focus to Remove key on cancel", async (screenKind) => {
    stubPhone(screenKind)
    access.hasPremiumAccess = true
    access.isSupporter = true
    licenses.data = [{ licenseKey: "KEY-1", status: "active", productName: "supporter" }]
    render(<SupportDialog open onOpenChange={() => {}} />)

    fireEvent.click(screen.getByRole("button", { name: "support.removeKey" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()

    const confirm = await screen.findByRole("alertdialog")
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryAllByRole("dialog")).toHaveLength(0)
    expect(confirm.hasAttribute("data-vaul-drawer")).toBe(screenKind === "upright")
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "actions.cancel" })))

    fireEvent.click(screen.getByRole("button", { name: "actions.cancel" }))
    const support = await screen.findByRole("dialog")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(support.hasAttribute("data-vaul-drawer")).toBe(screenKind === "upright")
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "support.removeKey" })))
  })

  it("cancels a queued confirmation when Support is closed before its exit finishes", async () => {
    stubPhone("upright")
    access.hasPremiumAccess = true
    access.isSupporter = true
    licenses.data = [{ licenseKey: "KEY-1", status: "active", productName: "supporter" }]
    const onOpenChange = vi.fn()
    const view = render(<SupportDialog open onOpenChange={onOpenChange} />)

    fireEvent.click(screen.getByRole("button", { name: "support.removeKey" }))
    view.rerender(<SupportDialog open={false} onOpenChange={onOpenChange} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    view.rerender(<SupportDialog open onOpenChange={onOpenChange} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByRole("dialog")).not.toBeNull()
    expect(screen.getByRole("button", { name: "support.removeKey" })).not.toBeNull()
  })
})
