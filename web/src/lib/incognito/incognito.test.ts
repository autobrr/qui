/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "@/i18n"
import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SPREADSHEET_THEME_ID } from "@/lib/spreadsheet-disguise"
import { useIncognito } from "."
import { LINUX_VOCAB, SHEET_VOCAB } from "./vocab"

const mode = vi.hoisted(() => ({ on: true }))
vi.mock("./mode", () => ({ useIncognitoMode: () => [mode.on, () => {}] }))

afterEach(() => {
  document.documentElement.removeAttribute("data-theme")
  mode.on = true
})

function view() {
  return renderHook(() => useIncognito()).result.current
}

describe("useIncognito", () => {
  it("gives one real value the same fake value on each call, and two real values two fake values", () => {
    const first = { hash: "aa11", name: "Some.Show.S01.1080p-GRP" }
    const second = { hash: "bb22", name: "Some.Show.S01.1080p-GRP" }
    const incognito = view()

    expect(incognito.torrentName(first)).toBe(view().torrentName(first))
    expect(incognito.torrentName(first)).not.toBe(incognito.torrentName(second))
    expect(incognito.torrentName(first)).not.toContain("Some.Show")
    expect(incognito.category("tv-one")).toBe(incognito.category("tv-one"))
    expect(incognito.category("tv-one")).not.toBe(incognito.category("tv-two"))
    expect(incognito.hash("cc33".repeat(10))).not.toBe(incognito.hash("dd44".repeat(10)))
    expect(incognito.hash("cc33".repeat(10))).toHaveLength(40)
  })

  it("numbers the value after the last name of a pool", () => {
    const incognito = view()
    const pool = LINUX_VOCAB.trackers
    const fakes = Array.from({ length: pool.length + 1 }, (_, i) => incognito.tracker(`pool-${i}.example.test`))

    expect(new Set(fakes).size).toBe(fakes.length)
    expect(fakes.some(fake => pool.includes(fake.replace(/-\d+\./, ".")) && !pool.includes(fake))).toBe(true)
  })

  it("gives a tracker's URL, domain and group one fake value", () => {
    const incognito = view()
    const domain = incognito.tracker("tracker.site-a.test")
    const passkeyUrl = "https://tracker.site-a.test/a1b2c3/announce"
    const udpUrl = "udp://TRACKER.site-a.test:1337/announce"

    expect(new URL(incognito.tracker(passkeyUrl)).hostname).toBe(domain)
    expect(new URL(incognito.tracker(udpUrl)).hostname).toBe(domain)
    expect(incognito.tracker(passkeyUrl)).toBe(incognito.tracker(passkeyUrl))
    expect(incognito.tracker(passkeyUrl)).not.toBe(incognito.tracker(udpUrl))
    expect(incognito.tracker(passkeyUrl)).not.toContain("a1b2c3")
    expect(incognito.tracker("Tracker.Site-A.test")).toBe(domain)
    expect(domain).not.toContain("site-a")
    expect(incognito.tracker("tracker.site-b.test")).not.toBe(domain)
  })

  it("keeps the DHT, PeX and LSD rows of a torrent as they are", () => {
    expect(view().tracker("** [DHT] **")).toBe("** [DHT] **")
    expect(view().tracker("** [PeX] **")).toBe("** [PeX] **")
    expect(view().tracker("** [LSD] **")).toBe("** [LSD] **")
  })

  it("hides a tracker name written like a DHT, PeX or LSD row", () => {
    expect(view().tracker("** [Planted Tracker] **")).not.toContain("Planted")
  })

  it("hides a tracker name that has no host", () => {
    for (const name of [":Planted Tracker", "/Planted Tracker"]) {
      expect(view().tracker(name).toLowerCase()).not.toContain("planted")
      expect(view().tracker(name)).toBe(view().tracker(` ${name.toLowerCase()} `))
    }
    expect(view().tracker("")).toBe("")
  })

  it("hides every kind of peer address", () => {
    expect(view().peerAddress("exampledestination.b32.i2p")).toBe("192.168.x.x:xxxxx")
  })

  it("keeps the tags of a torrent apart and masks each path segment", () => {
    const incognito = view()
    const [one, two] = incognito.tags("tag-one, tag-two").split(", ")

    expect(one).toBe(incognito.tag("tag-one"))
    expect(two).toBe(incognito.tag("tag-two"))
    expect(one).not.toBe(two)
    expect(incognito.filePath("Folder.Real/file.real.mkv").split("/")).toEqual([
      incognito.filePath("Folder.Real/x").split("/")[0],
      incognito.filePath("file.real.mkv"),
    ])
  })

  it("serves the spreadsheet pool when that theme is on", () => {
    const { result } = renderHook(() => useIncognito())
    act(() => {
      document.documentElement.setAttribute("data-theme", SPREADSHEET_THEME_ID)
      window.dispatchEvent(new Event("themechange"))
    })

    expect(SHEET_VOCAB.trackers).toContain(result.current.tracker("sheet.site-c.test"))
    expect(SHEET_VOCAB.savePaths).toContain(result.current.savePath("/data/sheet-real"))
    expect(SHEET_VOCAB.tags).toContain(result.current.tag("sheet-real-tag"))
  })

  it("gives the real value back with incognito off", () => {
    mode.on = false
    const incognito = view()
    mode.on = true

    expect(incognito.torrentName({ hash: "aa11", name: "Some.Show.S01.1080p-GRP" })).toBe("Some.Show.S01.1080p-GRP")
    expect(incognito.tracker("https://tracker.site-a.test/announce")).toBe("https://tracker.site-a.test/announce")
    expect(incognito.savePath("/data/real")).toBe("/data/real")
    expect(incognito.ratio({ hash: "aa11", ratio: 2.5 })).toBe(2.5)
    expect(incognito.peerAddress("exampledestination.b32.i2p")).toBe("exampledestination.b32.i2p")
  })
})
