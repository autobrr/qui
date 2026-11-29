/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { TruncatedText } from "@/components/ui/truncated-text"
import { TooltipProvider } from "@/components/ui/tooltip"
import { render, screen } from "@testing-library/react"
import { Clock } from "lucide-react"
import { describe, expect, it } from "vitest"

function badgeOf(text: string): HTMLElement {
  const badge = screen.getByText(text).closest<HTMLElement>("[data-slot=\"badge\"]")
  if (!badge) throw new Error(`no badge holds ${text}`)
  return badge
}

function looseText(element: HTMLElement): string[] {
  return [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "")
}

function labels(element: HTMLElement): string[] {
  return [...element.children].filter((child) => child.getAttribute("data-slot") === "badge-label").map((child) => child.textContent ?? "")
}

describe("Badge size", () => {
  it("sets 10 px text and keeps the padding of a plain badge", () => {
    render(<Badge size="sm" variant="outline" className="text-muted-foreground">Beta</Badge>)

    const classes = [...badgeOf("Beta").classList]
    expect(classes).toEqual(expect.arrayContaining(["text-10", "px-2", "py-0.5", "text-muted-foreground"]))
    expect(classes).not.toContain("text-xs")
  })
})

describe("Badge status variants", () => {
  it.each(["success", "warning", "info"] as const)("tints %s with its status color only", (status) => {
    render(<Badge variant={status}>Status</Badge>)

    const classes = [...badgeOf("Status").classList]
    expect(classes).toEqual(expect.arrayContaining([`border-${status}/20`, `bg-${status}/10`, `text-${status}`]))
    expect(classes.filter((name) => /^(bg|text|border)-(primary|secondary|foreground)/.test(name))).toEqual([])
  })
})

describe("Badge text", () => {
  it("puts the text beside an icon in one label that it trims to the letters", () => {
    const count = 31
    render(<Badge size="sm" variant="warning"><Clock />{count} {"waiting"}</Badge>)

    const badge = badgeOf("31 waiting")
    expect(looseText(badge)).toEqual([])
    expect(labels(badge)).toEqual(["31 waiting"])
    expect(badge.firstElementChild?.tagName.toLowerCase()).toBe("svg")
    expect([...badge.classList].filter((name) => name.includes("[text-box:trim-both_cap_alphabetic]"))).toHaveLength(1)
  })

  it("joins the text of fragments and arrays into one label", () => {
    render(<Badge><Clock /><>{1024}<>{["K", "iB"]}</></>{false}{null}</Badge>)

    const badge = badgeOf("1024KiB")
    expect(looseText(badge)).toEqual([])
    expect(labels(badge)).toEqual(["1024KiB"])
  })

  it("gives each run of text between two elements its own label", () => {
    render(<Badge>Up <Clock /> down</Badge>)

    const badge = badgeOf("Up")
    expect(looseText(badge)).toEqual([])
    expect(labels(badge)).toEqual(["Up ", " down"])
  })

  it("adds no label for blank text", () => {
    const { container } = render(<Badge><Clock />{" "}</Badge>)

    const badge = container.querySelector<HTMLElement>("[data-slot=\"badge\"]")
    if (!badge) throw new Error("no badge")
    expect(looseText(badge)).toEqual([])
    expect(labels(badge)).toEqual([])
  })

  it("labels the text inside the element that asChild renders", () => {
    render(<Badge asChild size="sm"><button type="button"><Clock />{31} waiting</button></Badge>)

    const button = screen.getByRole("button")
    expect(button.getAttribute("data-slot")).toBe("badge")
    expect(looseText(button)).toEqual([])
    expect(labels(button)).toEqual(["31 waiting"])
  })

  it("leaves an element child that holds text as it is", () => {
    render(<TooltipProvider><Badge><TruncatedText>indexer</TruncatedText></Badge></TooltipProvider>)

    const badge = badgeOf("indexer")
    expect(labels(badge)).toEqual([])
    expect(badge.firstElementChild?.getAttribute("data-slot")).toBe("truncated-text")
  })
})
