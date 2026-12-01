/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Sheet, SheetContent } from "@/components/ui/sheet"
import "@/i18n"
import { useIncognito } from "@/lib/incognito"
import { makeTorrent } from "@/test/mockTorrent"
import { render, renderHook, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { TorrentDetailsSheetTitle } from "./TorrentDetailsSheetTitle"

vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [true, () => {}] }))

it("names the fake torrent in the title of the details sheet in incognito mode", () => {
  const torrent = makeTorrent({ hash: "ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12", name: "Planted.Movie.2024.2160p-GRP" })
  const fakeName = renderHook(() => useIncognito()).result.current.torrentName(torrent)
  render(
    <Sheet open>
      <SheetContent aria-describedby={undefined}>
        <TorrentDetailsSheetTitle torrent={torrent} />
      </SheetContent>
    </Sheet>
  )

  const title = screen.getByRole("dialog").textContent ?? ""
  expect(title).not.toContain("Planted")
  expect(title).toContain(fakeName)
})
