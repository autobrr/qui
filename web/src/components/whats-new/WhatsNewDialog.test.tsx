/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"
import { stubPhone } from "@/test/stubPhone"
import type { LatestRelease } from "@/types"

import { WhatsNewDialog } from "./WhatsNewDialog"

const release: LatestRelease = {
  tag_name: "v1.38.0",
  name: "v1.38.0",
  body: "## Highlights\n\n### Faster sync\n\nSynced faster.\n",
  html_url: "https://example.invalid/releases/v1.38.0",
  published_at: "2026-12-08T12:00:00Z",
}

describe("WhatsNewDialog", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, renders as a %s with a close button beside its link footer", (screenKind, expected) => {
    stubPhone(screenKind)
    const onOpenChange = vi.fn()
    render(<WhatsNewDialog release={release} open onOpenChange={onOpenChange} />)

    const panel = screen.getByRole("dialog")
    expect(panel.hasAttribute("data-vaul-drawer")).toBe(expected === "drawer")
    if (expected === "dialog") expect(panel.getAttribute("data-slot")).toBe("dialog-content")
    expect(screen.getByRole("link", { name: "Full release notes" })).not.toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
