/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { useState, type ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MOBILE_QUERY, NARROW_PHONE_QUERY, SIDEWAYS_PHONE_QUERY } from "@/hooks/useMediaQuery"

import { SectionedPage } from "./SectionedPage"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const GROUPS = [{ label: "General", sections: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }] }] as const
type Section = "a" | "b"

type Width = "phone" | "sideways" | "desktop"

function stubWidth(initial: Width) {
  let kind = initial
  const listeners = new Set<() => void>()
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches:
      (kind === "phone" && (query === MOBILE_QUERY || query === NARROW_PHONE_QUERY)) ||
      (kind === "sideways" && query === SIDEWAYS_PHONE_QUERY),
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }))
  return (next: Width) => act(() => {
    kind = next
    listeners.forEach((listener) => listener())
  })
}

function Draft() {
  const [value, setValue] = useState("")
  return <input aria-label="Key" value={value} onChange={(event) => setValue(event.target.value)} />
}

function renderPage(section: Section | undefined, onSectionChange = vi.fn(), content: (shown: Section) => ReactNode = (shown) => <p>content of {shown}</p>) {
  const page = (current: Section | undefined) => (
    <main>
      <SectionedPage title="Settings" description="All settings" groups={GROUPS} section={current} defaultSection="a" onSectionChange={onSectionChange}>
        {content}
      </SectionedPage>
    </main>
  )
  const view = render(page(section))
  return { onSectionChange, rerender: (next: Section | undefined) => view.rerender(page(next)) }
}

describe("SectionedPage", () => {
  it.each([
    { state: "a loaded page", loading: false, width: "desktop" as const, section: "a" as const, press: "entry", changes: 1 },
    { state: "a loading page", loading: true, width: "desktop" as const, section: "a" as const, press: "entry", changes: 0 },
    { state: "a loaded menu", loading: false, width: "phone" as const, section: undefined, press: "entry", changes: 1 },
    { state: "a loading menu", loading: true, width: "phone" as const, section: undefined, press: "entry", changes: 0 },
    { state: "a loaded section", loading: false, width: "phone" as const, section: "b" as const, press: "back", changes: 1 },
    { state: "a loading section", loading: true, width: "phone" as const, section: "b" as const, press: "back", changes: 0 },
  ])("changes the section from $state on a $width $changes time(s) when the user presses the $press", ({ loading, width, section, press, changes }) => {
    stubWidth(width)
    const onSectionChange = vi.fn()
    render(
      <main>
        <SectionedPage loading={loading} title="Settings" groups={GROUPS} section={section} defaultSection="a" onSectionChange={onSectionChange}>
          {(shown) => <p>content of {shown}</p>}
        </SectionedPage>
      </main>
    )

    const target = press === "back" ? screen.getByRole("button", { name: "Settings" }) : within(screen.getByRole("navigation", { name: "Settings", hidden: true })).getAllByRole("button", { hidden: true })[1]
    fireEvent.click(target)

    expect(onSectionChange).toHaveBeenCalledTimes(changes)
  })

  it("shows the status of a section beside its label and tells the page when the user points at a section", () => {
    stubWidth("desktop")
    const onSectionIntent = vi.fn()
    const groups = [{ sections: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta", status: <span>2 running</span> }] }] as const
    render(
      <main>
        <SectionedPage title="Settings" groups={groups} section="a" defaultSection="a" onSectionChange={vi.fn()} onSectionIntent={onSectionIntent}>
          {(shown) => <p>content of {shown}</p>}
        </SectionedPage>
      </main>
    )

    const beta = screen.getByRole("button", { name: /Beta/ })
    expect(beta.textContent).toContain("2 running")
    fireEvent.focus(beta)

    expect(onSectionIntent).toHaveBeenCalledWith("b")
  })

  it("shows the default section on a wide screen and opens a new one at the top of the page", () => {
    stubWidth("desktop")
    const { onSectionChange } = renderPage(undefined)
    const main = screen.getByRole("main")
    Object.defineProperty(main, "scrollTop", { value: 500, writable: true })

    expect(screen.getByText("content of a")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Beta" }))

    expect(main.scrollTop).toBe(0)
    expect(onSectionChange).toHaveBeenCalledWith("b", { replace: true })
  })

  it("shows the menu first on a phone, adds a history entry for the section that the user taps, and goes back to the menu", () => {
    stubWidth("phone")
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {})
    const { onSectionChange, rerender } = renderPage(undefined)

    expect(screen.queryByText(/content of/)).toBeNull()
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Settings")
    fireEvent.click(screen.getByRole("button", { name: "Beta" }))
    rerender("b")

    expect(onSectionChange).toHaveBeenCalledWith("b", { replace: false })
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Beta")
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))

    expect(back).toHaveBeenCalledOnce()
    expect(onSectionChange).toHaveBeenCalledTimes(1)
  })

  it("asks the page before it leaves a section, from the phone back button and from the section list, and not for the section that already shows", () => {
    const setWidth = stubWidth("phone")
    const onSectionChange = vi.fn()
    const leaves: (() => void)[] = []
    const groups = [{ sections: [{ value: "a", label: "Alpha", hint: "What Alpha holds" }, { value: "b", label: "Beta" }] }] as const
    const page = (current: Section | undefined) => (
      <main>
        <SectionedPage title="Settings" groups={groups} section={current} defaultSection="a" onSectionChange={onSectionChange} confirmLeave={(leave) => leaves.push(leave)} sectionHref={(section) => `/settings?tab=${section}`}>
          {(shown) => <p>content of {shown}</p>}
        </SectionedPage>
      </main>
    )
    const view = render(page(undefined))

    expect(screen.getByText("What Alpha holds")).not.toBeNull()
    expect(screen.getByRole("link", { name: /Beta/ }).getAttribute("href")).toBe("/settings?tab=b")
    fireEvent.click(screen.getByRole("link", { name: /Beta/ }))
    expect(leaves).toHaveLength(0)
    expect(onSectionChange).toHaveBeenLastCalledWith("b", { replace: false })

    view.rerender(page("b"))
    onSectionChange.mockClear()
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))
    expect(leaves).toHaveLength(1)
    expect(onSectionChange).not.toHaveBeenCalled()

    setWidth("desktop")
    fireEvent.click(screen.getByRole("link", { name: "Beta" }))
    expect(leaves).toHaveLength(1)
    fireEvent.click(screen.getByRole("link", { name: "Alpha" }))
    expect(leaves).toHaveLength(2)
    expect(onSectionChange).toHaveBeenCalledTimes(1)
    act(() => leaves[1]())
    expect(onSectionChange).toHaveBeenLastCalledWith("a", { replace: true })
  })

  it("returns to the menu in place when a link opened the section, also after a tap on another section", () => {
    stubWidth("phone")
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {})
    const { onSectionChange, rerender } = renderPage("b")
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))

    expect(back).not.toHaveBeenCalled()
    expect(onSectionChange).toHaveBeenLastCalledWith(undefined, { replace: true })

    rerender(undefined)
    fireEvent.click(screen.getByRole("button", { name: "Beta" }))
    rerender("b")
    rerender("a")
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))

    expect(back).not.toHaveBeenCalled()
    expect(onSectionChange).toHaveBeenLastCalledWith(undefined, { replace: true })
  })

  it("goes back to the menu in place when links left the section that the menu opened and then opened it again", () => {
    stubWidth("phone")
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {})
    const { onSectionChange, rerender } = renderPage(undefined)
    fireEvent.click(screen.getByRole("button", { name: "Beta" }))
    rerender("b")
    rerender("a")
    rerender("b")
    fireEvent.click(screen.getByRole("button", { name: "Settings" }))

    expect(back).not.toHaveBeenCalled()
    expect(onSectionChange).toHaveBeenLastCalledWith(undefined, { replace: true })
  })

  it("keeps what the user typed in a section when the window narrows to a phone and widens again", () => {
    const resize = stubWidth("desktop")
    renderPage("b", vi.fn(), () => <Draft />)
    const key = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Key" })
    fireEvent.change(key(), { target: { value: "draft" } })

    resize("phone")
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Beta")
    expect(key().value).toBe("draft")

    resize("desktop")
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Settings")
    expect(key().value).toBe("draft")
  })

  it("shows the menu first on a phone turned sideways", () => {
    stubWidth("sideways")
    renderPage(undefined)

    expect(screen.queryByText(/content of/)).toBeNull()
    expect(screen.getByRole("button", { name: "Beta" })).not.toBeNull()
  })

  it("returns to the place in the menu where the user tapped", () => {
    stubWidth("phone")
    const { rerender } = renderPage(undefined)
    const main = screen.getByRole("main")
    Object.defineProperty(main, "scrollTop", { value: 300, writable: true })

    fireEvent.click(screen.getByRole("button", { name: "Beta" }))
    rerender("b")
    expect(main.scrollTop).toBe(0)
    main.scrollTop = 900
    rerender(undefined)

    expect(main.scrollTop).toBe(300)
  })
})
