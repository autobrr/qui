/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/i18n"

import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useHandoff } from "@/components/kit/use-handoff"
import { Button } from "@/components/ui/button"
import { stubPhone } from "@/test/stubPhone"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function MenuThenPanel() {
  const [menu, setMenu] = useState(true)
  const [panel, setPanel] = useState(false)
  const handoff = useHandoff(setMenu)
  return (
    <>
      <ResponsiveDialog kind="quick" closeButton open={menu} onOpenChange={setMenu} onCloseAutoFocus={handoff.onCloseAutoFocus} title="Actions">
        <Button onClick={() => handoff.handOff(() => setPanel(true))}>Rename</Button>
      </ResponsiveDialog>
      <ResponsiveDialog kind="quick" open={panel} onOpenChange={setPanel} title="Rename torrent">
        <input aria-label="Name" />
      </ResponsiveDialog>
    </>
  )
}

describe("useHandoff", () => {
  it.each(["upright", "tablet", "desktop"] as const)("on a %s screen, opens the next panel only after the menu has left", async (screenKind) => {
    stubPhone(screenKind)
    render(<MenuThenPanel />)

    fireEvent.click(screen.getByRole("button", { name: "Rename" }))
    const titles = () => screen.queryAllByRole("dialog").map(dialog => dialog.getAttribute("aria-labelledby") && document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent)
    expect(titles()).not.toContain("Rename torrent")

    await waitFor(() => expect(titles()).toEqual(["Rename torrent"]))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
  })
})
