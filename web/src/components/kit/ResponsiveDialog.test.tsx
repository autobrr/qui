/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"

import { OTHER_DIALOG } from "@/components/command-palette/CommandPalette"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ResponsiveCommand, ResponsiveCommandItem, ResponsiveCommandList, ResponsiveCommandPopover } from "@/components/ui/responsive-command-popover"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { stubPhone } from "@/test/stubPhone"

import { BottomSheet, ResponsiveDialog, type PanelKind, type ResponsiveDialogProps } from "./ResponsiveDialog"

type Screen = "upright" | "sideways" | "tablet" | "desktop"

function renderPanel(props: Partial<ResponsiveDialogProps> & { kind: PanelKind }) {
  return render(
    <ResponsiveDialog open onOpenChange={() => {}} title="Edit" {...props}>
      {props.children ?? <input aria-label="Name" />}
    </ResponsiveDialog>
  )
}

function shape() {
  if (document.querySelector("[data-vaul-drawer]")) return "drawer"
  if (document.querySelector("[data-slot=\"sheet-content\"]")) return "sheet"
  if (document.querySelector("[data-slot=\"alert-dialog-content\"]")) return "alert dialog"
  if (document.querySelector("[data-slot=\"dialog-content\"]")) return "dialog"
  return "none"
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView")
})

describe("ResponsiveDialog", () => {
  it.each([
    ["upright", "quick", "drawer"],
    ["upright", "form", "sheet"],
    ["sideways", "quick", "drawer"],
    ["sideways", "form", "sheet"],
    ["tablet", "quick", "dialog"],
    ["tablet", "form", "dialog"],
    ["desktop", "quick", "dialog"],
    ["desktop", "form", "dialog"],
  ] as const)("on a %s screen, a %s panel opens as a %s that blocks Find", (screenKind: Screen, kind, expected) => {
    stubPhone(screenKind)
    renderPanel({ kind })

    expect(shape()).toBe(expected)
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(document.querySelector(OTHER_DIALOG)).not.toBeNull()
  })

  it.each([
    ["tablet", "dialog", true],
    ["tablet", "alertdialog", false],
    ["desktop", "dialog", true],
    ["desktop", "alertdialog", false],
  ] as const)("on a %s screen, a click outside closes the panel with role %s: %s", async (screenKind, role, closes) => {
    stubPhone(screenKind)
    const onOpenChange = vi.fn()
    renderPanel({ kind: "quick", role, onOpenChange, footer: <Button>Cancel</Button> })
    screen.getByRole(role)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(onOpenChange.mock.calls.some(([open]) => open === false)).toBe(closes)
  })

  it.each([
    ["upright", "form", true, undefined, true],
    ["desktop", "form", true, undefined, true],
    ["upright", "quick", false, undefined, true],
    ["upright", "quick", true, undefined, false],
    ["upright", "quick", true, true, true],
    ["desktop", "quick", false, undefined, true],
    ["desktop", "quick", true, undefined, false],
    ["desktop", "quick", true, true, true],
  ] as const)("on a %s screen, a %s panel with a footer %s and closeButton %s closes from a close button: %s", (screenKind, kind, footer, closeButton, closes) => {
    stubPhone(screenKind)
    const onOpenChange = vi.fn()
    const footerSlot = footer ? <Button>Cancel</Button> : undefined
    renderPanel(kind === "form" ? { kind, onOpenChange, footer: footerSlot } : { kind, onOpenChange, closeButton, footer: footerSlot })

    const close = screen.queryByRole("button", { name: "Close" })
    if (close) fireEvent.click(close)

    expect(onOpenChange.mock.calls.some(([open]) => open === false)).toBe(closes)
  })

  it.each([
    ["upright", "quick"],
    ["upright", "form"],
    ["desktop", "quick"],
  ] as const)("on a %s screen, a %s panel that is not dismissible stays open on Escape and the close button", (screenKind, kind) => {
    stubPhone(screenKind)
    const onOpenChange = vi.fn()
    renderPanel(kind === "form" ? { kind, onOpenChange, dismissible: false } : { kind, onOpenChange, dismissible: false, closeButton: true })

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    const close = screen.getByRole("button", { name: "Close" })
    fireEvent.click(close)

    expect(onOpenChange).not.toHaveBeenCalled()
    expect((close as HTMLButtonElement).disabled).toBe(true)
  })

  const focusName = (event: Event) => {
    event.preventDefault()
    screen.getByRole("textbox", { name: "Name" }).focus()
  }

  it.each([
    ["upright", "form", "default", false],
    ["upright", "quick", "default", false],
    ["sideways", "form", "default", false],
    ["tablet", "form", "default", false],
    ["tablet", "quick", "default", false],
    ["desktop", "form", "default", true],
    ["upright", "form", "caller", false],
    ["tablet", "quick", "caller", false],
    ["desktop", "quick", "caller", true],
    ["upright", "quick", "autoFocus", false],
    ["tablet", "form", "autoFocus", false],
    ["desktop", "form", "autoFocus", true],
  ] as const)("on a %s screen, a %s panel whose field takes focus by %s has the field focused after it opens: %s", async (screenKind, kind, source, focusesField) => {
    stubPhone(screenKind)
    renderPanel({
      kind,
      footer: <Button>Save</Button>,
      onOpenAutoFocus: source === "caller" ? focusName : undefined,
      children: <input aria-label="Name" autoFocus={source === "autoFocus"} />,
    })

    await waitFor(() => expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true))
    expect(document.activeElement === screen.getByRole("textbox", { name: "Name" })).toBe(focusesField)
  })

  it.each(["upright", "tablet"] as const)("on a %s screen, keeps a button that the caller focuses on open", async (screenKind) => {
    stubPhone(screenKind)
    renderPanel({
      kind: "quick",
      footer: <Button>Cancel</Button>,
      onOpenAutoFocus: (event) => {
        event.preventDefault()
        screen.getByRole("button", { name: "Cancel" }).focus()
      },
    })

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
  })

  it("lets a tablet dialog fit above the on-screen keyboard", () => {
    stubPhone("tablet")
    vi.stubGlobal("innerHeight", 1133)
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { offsetTop: 0, height: 700, width: 744 }))
    renderPanel({ kind: "form" })

    expect(screen.getByRole("dialog").style.maxHeight).toBe("676px")
  })

  it("leaves a desktop dialog alone when the visual viewport shrinks", () => {
    stubPhone("desktop")
    vi.stubGlobal("innerHeight", 1133)
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { offsetTop: 0, height: 700, width: 1280 }))
    renderPanel({ kind: "form" })

    expect(screen.getByRole("dialog").style.maxHeight).toBe("")
  })

  it("holds a phone form to the part of the screen above the keyboard", () => {
    stubPhone("upright")
    vi.stubGlobal("innerHeight", 844)
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { offsetTop: 40, height: 500, width: 390 }))
    renderPanel({ kind: "form" })

    const sheet = screen.getByRole("dialog")
    expect(sheet.style.top).toContain("40px")
    expect(sheet.style.height).toContain("500px")
  })

  it("lifts a phone quick drawer above the keyboard", () => {
    stubPhone("upright")
    vi.stubGlobal("innerHeight", 844)
    vi.stubGlobal("visualViewport", Object.assign(new EventTarget(), { offsetTop: 0, height: 500, width: 390 }))
    renderPanel({ kind: "quick" })

    expect(screen.getByRole("dialog").style.bottom).toBe("344px")
  })

  it.each([
    ["dialog", "dialog"],
    ["alertdialog", "alert dialog"],
  ] as const)("keeps a form's typed draft and focus when crossing 640 px both ways (role %s)", (role, wideShape) => {
    function DraftField() {
      const [value, setValue] = useState("")
      return <input aria-label="Draft" value={value} onChange={(event) => setValue(event.target.value)} />
    }

    const resize = stubPhone("upright")
    renderPanel({ kind: "form", role, children: <DraftField /> })
    expect(shape()).toBe("sheet")

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Draft" })
    input.focus()
    fireEvent.change(input, { target: { value: "unsaved-edit" } })
    expect(document.activeElement).toBe(input)

    act(() => resize("tablet"))
    expect(shape()).toBe(wideShape)
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Draft" }).value).toBe("unsaved-edit")
    expect(document.activeElement).toBe(input)

    act(() => resize("upright"))
    expect(shape()).toBe("sheet")
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Draft" }).value).toBe("unsaved-edit")
    expect(document.activeElement).toBe(input)

    act(() => resize("desktop"))
    expect(shape()).toBe(wideShape)
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Draft" }).value).toBe("unsaved-edit")
    expect(document.activeElement).toBe(input)

    act(() => resize("upright"))
    expect(shape()).toBe("sheet")
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Draft" }).value).toBe("unsaved-edit")
    expect(document.activeElement).toBe(input)
  })

  it("closes only an open picker on the first outside click on desktop, then the dialog on the second", async () => {
    stubPhone("desktop")
    function DialogWithPicker() {
      const [dialogOpen, setDialogOpen] = useState(true)
      const [pickerOpen, setPickerOpen] = useState(false)
      const [draft, setDraft] = useState("")
      return (
        <ResponsiveDialog kind="form" open={dialogOpen} onOpenChange={setDialogOpen} title="Add Torrent">
          <input aria-label="Save path" value={draft} onChange={event => setDraft(event.target.value)} />
          <ResponsiveCommandPopover
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            title="Tags"
            trigger={<Button type="button">Add tags</Button>}
          >
            <ResponsiveCommand>
              <ResponsiveCommandList>
                <ResponsiveCommandItem value="movies">Movies</ResponsiveCommandItem>
              </ResponsiveCommandList>
            </ResponsiveCommand>
          </ResponsiveCommandPopover>
        </ResponsiveDialog>
      )
    }

    render(<DialogWithPicker />)
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Save path" })
    fireEvent.change(input, { target: { value: "/downloads" } })
    fireEvent.click(screen.getByRole("button", { name: "Add tags" }))
    screen.getByRole("option", { name: "Movies" })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(screen.queryByRole("option", { name: "Movies" })).toBeNull()
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Save path" }).value).toBe("/downloads")

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("closes only a non-modal menu dismissed on pointerdown before closing the desktop dialog", async () => {
    stubPhone("desktop")
    function DialogWithMenu() {
      const [dialogOpen, setDialogOpen] = useState(true)
      const [menuOpen, setMenuOpen] = useState(false)
      return (
        <ResponsiveDialog kind="form" open={dialogOpen} onOpenChange={setDialogOpen} title="Edit">
          <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button type="button">Actions</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>Pause</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ResponsiveDialog>
      )
    }

    render(<DialogWithMenu />)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    fireEvent.pointerDown(screen.getByRole("button", { name: "Actions" }), { button: 0, ctrlKey: false })
    screen.getByRole("menuitem", { name: "Pause" })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(screen.queryByRole("menuitem", { name: "Pause" })).toBeNull()
    expect(screen.getByRole("dialog")).toBeTruthy()

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("closes only an open picker on Escape on desktop", async () => {
    stubPhone("desktop")
    function DialogWithPicker() {
      const [dialogOpen, setDialogOpen] = useState(true)
      const [pickerOpen, setPickerOpen] = useState(false)
      return (
        <ResponsiveDialog kind="form" open={dialogOpen} onOpenChange={setDialogOpen} title="Add Torrent">
          <ResponsiveCommandPopover
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            title="Tags"
            trigger={<Button type="button">Add tags</Button>}
          >
            <ResponsiveCommand>
              <ResponsiveCommandList>
                <ResponsiveCommandItem value="movies">Movies</ResponsiveCommandItem>
              </ResponsiveCommandList>
            </ResponsiveCommand>
          </ResponsiveCommandPopover>
        </ResponsiveDialog>
      )
    }

    render(<DialogWithPicker />)
    fireEvent.click(screen.getByRole("button", { name: "Add tags" }))
    screen.getByRole("option", { name: "Movies" })

    fireEvent.keyDown(document.body, { key: "Escape" })

    expect(screen.queryByRole("option", { name: "Movies" })).toBeNull()
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("closes only an open popover on the first outside click of a side sheet", async () => {
    function SheetWithPopover() {
      const [sheetOpen, setSheetOpen] = useState(true)
      const [popoverOpen, setPopoverOpen] = useState(false)
      return (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent side="right" aria-describedby={undefined}>
            <SheetTitle>Details</SheetTitle>
            <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
              <PopoverTrigger asChild>
                <Button type="button">Filter</Button>
              </PopoverTrigger>
              <PopoverContent>Options</PopoverContent>
            </Popover>
          </SheetContent>
        </Sheet>
      )
    }

    render(<SheetWithPopover />)
    fireEvent.click(screen.getByRole("button", { name: "Filter" }))
    screen.getByText("Options")
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(screen.queryByText("Options")).toBeNull()
    expect(screen.getByRole("dialog")).toBeTruthy()

    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)

    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

describe("BottomSheet", () => {
  it.each([true, false])("closes on Escape only while it is dismissible (dismissible %s)", (dismissible) => {
    const onOpenChange = vi.fn()
    render(
      <BottomSheet open onOpenChange={onOpenChange} dismissible={dismissible} title="Delete">
        <span>Rows</span>
      </BottomSheet>
    )

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(onOpenChange.mock.calls.some(([open]) => open === false)).toBe(dismissible)
  })

  it("runs the click of the headerStart control and keeps the sheet open", () => {
    const onBack = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="Limits" headerStart={<button type="button" onClick={onBack}>Back</button>}>
        <span>Rows</span>
      </BottomSheet>
    )

    fireEvent.click(screen.getByRole("button", { name: "Back" }))

    expect(onBack).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
