/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { expect, it, vi } from "vitest"

import "@/i18n"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { RestartOverlay } from "@/components/settings/RestartOverlay"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { stubCloseWatcher } from "@/test/stubCloseWatcher"
import { stubPhone } from "@/test/stubPhone"

function Panel({ busy = false, role = "dialog" }: { busy?: boolean; role?: "dialog" | "alertdialog" }) {
  const [open, setOpen] = useState(true)
  return <ResponsiveDialog kind="quick" role={role} open={open} onOpenChange={setOpen} dismissible={!busy} title="Edit" />
}

it.each(["dialog", "alertdialog"] as const)("Back closes a centered %s without changing the route or adding a history step", role => {
  stubPhone("tablet")
  const back = stubCloseWatcher()
  const route = location.href
  const steps = history.length
  render(<Panel role={role} />)
  screen.getByRole(role)

  back()

  expect(screen.queryByRole(role)).toBeNull()
  expect(location.href).toBe(route)
  expect(history.length).toBe(steps)
  expect(back()).toBe("navigate")
})

it.each(["Escape", "Close"])("%s leaves the next Back to the browser", action => {
  stubPhone("desktop")
  const back = stubCloseWatcher()
  const ui = render(<Panel busy />)
  expect(back()).toBe("handled")
  ui.rerender(<Panel />)

  if (action === "Escape") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
  else fireEvent.click(screen.getByRole("button", { name: "Close" }))

  expect(screen.queryByRole("dialog")).toBeNull()
  expect(back()).toBe("navigate")
})

it("a busy drawer keeps handling Back until it can close", () => {
  stubPhone("upright")
  const back = stubCloseWatcher()
  const ui = render(<Panel busy />)

  expect(back()).toBe("handled")
  expect(back()).toBe("handled")
  screen.getByRole("dialog")
  ui.rerender(<Panel />)
  back()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("Back cannot dismiss a restart or leave the page behind it", () => {
  const back = stubCloseWatcher()
  render(<RestartOverlay state="waiting" />)
  expect(back()).toBe("handled")
  expect(back()).toBe("handled")
  screen.getByRole("dialog")
})

it("Escape still closes a panel when the browser lacks CloseWatcher", () => {
  stubPhone("desktop")
  vi.stubGlobal("CloseWatcher", undefined)
  render(<Panel />)
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("Back closes a dropdown without closing its side sheet", () => {
  const back = stubCloseWatcher()
  render(
    <Sheet>
      <SheetTrigger>Details</SheetTrigger>
      <SheetContent side="right" aria-describedby={undefined}>
        <SheetTitle>Details</SheetTitle>
        <DropdownMenu>
          <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
          <DropdownMenuContent><DropdownMenuItem>Pause</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </SheetContent>
    </Sheet>
  )
  fireEvent.click(screen.getByText("Details"))
  fireEvent.keyDown(screen.getByText("Actions"), { key: "Enter" })
  screen.getByRole("menu")
  back()
  expect(screen.queryByRole("menu")).toBeNull()
  screen.getByRole("dialog")
  back()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("Back closes an uncontrolled select without choosing an option", () => {
  const back = stubCloseWatcher()
  render(
    <Select>
      <SelectTrigger><SelectValue placeholder="Category" /></SelectTrigger>
      <SelectContent><SelectItem value="movies">Movies</SelectItem></SelectContent>
    </Select>
  )
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
  screen.getByRole("listbox")
  back()
  expect(screen.queryByRole("listbox")).toBeNull()
  expect(screen.getByRole("combobox").textContent).toBe("Category")
})

it("Back closes a context menu opened on a row", () => {
  const back = stubCloseWatcher()
  render(
    <ContextMenu>
      <ContextMenuTrigger>Row</ContextMenuTrigger>
      <ContextMenuContent><ContextMenuItem>Pause</ContextMenuItem></ContextMenuContent>
    </ContextMenu>
  )
  fireEvent.contextMenu(screen.getByText("Row"))
  screen.getByRole("menu")
  back()
  expect(screen.queryByRole("menu")).toBeNull()
})

it("Back closes a popover that starts open", () => {
  const back = stubCloseWatcher()
  render(
    <Popover defaultOpen>
      <PopoverTrigger>Filter</PopoverTrigger>
      <PopoverContent>Options</PopoverContent>
    </Popover>
  )
  screen.getByText("Options")
  back()
  expect(screen.queryByText("Options")).toBeNull()
})
