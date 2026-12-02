/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"

import { Facts } from "./Facts"

describe("Facts", () => {
  it("shows the copy button of a fact with copyShown also without a hover, and keeps the others for a hover", () => {
    render(
      <TooltipProvider>
        <Facts
          items={[
            { label: "Address", value: "https://qui.example.test/api/mcp", copy: "https://qui.example.test/api/mcp", copyShown: true },
            { label: "Version", value: "1.2.3", copy: "1.2.3" },
          ]}
        />
      </TooltipProvider>
    )

    expect(screen.getByRole("button", { name: "Copy Address" }).className).not.toContain("pointer-fine:opacity-0")
    expect(screen.getByRole("button", { name: "Copy Version" }).className).toContain("pointer-fine:opacity-0")
  })
})
