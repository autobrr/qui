/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import type { AnchorHTMLAttributes, ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"
import { stubPhone } from "@/test/stubPhone"

import { MobileAppearanceDialog } from "./MobileAppearanceDialog"

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...props} onClick={(event) => { event.preventDefault(); props.onClick?.(event) }}>{children}</a>
  ),
}))
vi.mock("@/hooks/useCustomThemes", () => ({ useCustomThemes: () => ({ customThemes: [] }) }))
vi.mock("@/hooks/useLicense", () => ({ useHasPremiumAccess: () => ({ hasPremiumAccess: true, isSupporter: false }) }))

describe("MobileAppearanceDialog", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
  ] as const)("on a %s screen, renders Appearance as a %s with a close button and no focused text field", async (screenKind, expected) => {
    stubPhone(screenKind)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MobileAppearanceDialog open onOpenChange={() => {}} />
      </QueryClientProvider>
    )

    const panel = screen.getByRole("dialog", { name: "Appearance" })
    expect(panel.hasAttribute("data-vaul-drawer")).toBe(expected === "drawer")
    if (expected === "dialog") expect(panel.getAttribute("data-slot")).toBe("dialog-content")
    expect(screen.getByRole("button", { name: "Close" })).not.toBeNull()
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true))
    expect(document.activeElement?.tagName).not.toBe("INPUT")
  })
})
