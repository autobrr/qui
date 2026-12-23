/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { EditTrackerDialog } from "@/components/torrents/TorrentDialogs"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  incognito: false,
  showValues: false,
}))
const translation = vi.hoisted(() => ({
  t: (key: string, values?: Record<string, unknown>) =>
    mocks.showValues && values ? [key, ...Object.values(values)].join(" ") : key,
}))
vi.mock("react-i18next", () => ({
  useTranslation: () => translation,
}))
vi.mock("@/lib/incognito/mode", () => ({
  useIncognitoMode: () => [mocks.incognito, () => {}],
}))

afterEach(() => {
  cleanup()
  mocks.incognito = false
  mocks.showValues = false
})

describe("EditTrackerDialog", () => {
  it("makes a single detected tracker URL read-only and submits the new URL", async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const url = "http://tracker.example.invalid/announce"
    render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url }]}
        selectedHashes={["a".repeat(40)]}
        onConfirm={onConfirm}
      />
    )

    const oldInput = document.getElementById("oldURL") as HTMLInputElement
    const newInput = document.getElementById("newURL") as HTMLInputElement
    expect(oldInput.value).toBe(url)
    expect(oldInput.readOnly).toBe(true)

    await user.type(newInput, "https://tracker.example.invalid/announce")
    await user.click(screen.getByRole("button", { name: /dialogs\.editTracker\.confirmCount/ }))
    expect(onConfirm).toHaveBeenCalledWith(url, "https://tracker.example.invalid/announce")
  })

  it("allows editing the current tracker URL when none are detected", async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[]}
        selectedHashes={[]}
        onConfirm={onConfirm}
      />
    )

    const oldInput = document.getElementById("oldURL") as HTMLInputElement
    const newInput = document.getElementById("newURL") as HTMLInputElement
    expect(oldInput.readOnly).toBe(false)

    await user.type(oldInput, "http://tracker.example.invalid/announcx")
    await user.keyboard("{Backspace}e")
    expect(oldInput.value).toBe("http://tracker.example.invalid/announce")

    await user.type(newInput, "https://tracker.example.invalid/announce")
    await user.click(screen.getByRole("button", { name: "dialogs.editTracker.confirm" }))
    expect(onConfirm).toHaveBeenCalledWith(
      "http://tracker.example.invalid/announce",
      "https://tracker.example.invalid/announce"
    )
  })

  it("updates current tracker URL when detected URLs load or upgrade from HTTP to HTTPS", () => {
    const { rerender } = render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[]}
        loadingURLs
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )

    rerender(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: "http://tracker.example.invalid/announce", count: 4 }]}
        loadingURLs={false}
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )
    expect((document.getElementById("oldURL") as HTMLInputElement).value).toBe("http://tracker.example.invalid/announce")

    rerender(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: "https://tracker.example.invalid/announce", count: 4 }]}
        loadingURLs={false}
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )
    expect((document.getElementById("oldURL") as HTMLInputElement).value).toBe("https://tracker.example.invalid/announce")
  })

  it("shows the per-URL torrent count when multiple URLs exist for a domain", async () => {
    mocks.showValues = true
    const user = userEvent.setup()
    const urlA = "https://tracker.example.invalid/announce?passkey=aaa"
    const urlB = "https://tracker.example.invalid/announce?passkey=bbb"
    render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: urlA, count: 12 }, { url: urlB, count: 3 }]}
        torrentCount={15}
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )

    expect(screen.getByRole("button", { name: "dialogs.editTracker.confirmCount 12" })).toBeTruthy()
    await user.selectOptions(screen.getByRole("combobox"), urlB)
    expect(screen.getByRole("button", { name: "dialogs.editTracker.confirmCount 3" })).toBeTruthy()
  })

  it("preserves the auto-selected HTTP URL as its HTTPS equivalent when conversion reorders the list", () => {
    const httpZ = "http://tracker.example.invalid/z/announce"
    const httpsA = "https://tracker.example.invalid/a/announce"
    const httpsZ = "https://tracker.example.invalid/z/announce"
    const { rerender } = render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: httpZ, count: 2 }, { url: httpsA, count: 5 }]}
        torrentCount={7}
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )

    const select = screen.getByRole("combobox") as HTMLSelectElement
    expect(select.value).toBe(httpZ)

    rerender(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: httpsA, count: 5 }, { url: httpsZ, count: 2 }]}
        torrentCount={7}
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )

    expect(select.value).toBe(httpsZ)
  })

  it("shows the uncounted confirm label when a selected URL count is unavailable", () => {
    mocks.showValues = true
    const urlA = "https://tracker.example.invalid/announce?passkey=aaa"
    const urlB = "https://tracker.example.invalid/announce?passkey=bbb"
    render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: urlA, count: undefined }, { url: urlB, count: undefined }]}
        torrentCount={7}
        selectedHashes={[]}
        onConfirm={vi.fn()}
      />
    )

    expect(screen.getByRole("button", { name: "dialogs.editTracker.confirm" })).toBeTruthy()
  })

  it("drops the detected URL and keeps the typed replacement when a refresh fails", async () => {
    mocks.incognito = true
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const detected = "http://tracker.example.invalid/passkey-planted/announce"
    const replacement = "https://new.example.invalid/announce"
    const dialog = (trackerURLs: Array<{ url: string; count: number }>, loadingURLs: boolean) => (
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={trackerURLs}
        loadingURLs={loadingURLs}
        selectedHashes={[]}
        onConfirm={onConfirm}
      />
    )
    const { rerender } = render(dialog([{ url: detected, count: 4 }], false))
    await user.type(document.getElementById("newURL") as HTMLInputElement, replacement)

    rerender(dialog([], true))
    rerender(dialog([], false))

    const oldInput = document.getElementById("oldURL") as HTMLInputElement
    const confirm = screen.getByRole("button", { name: "dialogs.editTracker.confirm" }) as HTMLButtonElement
    expect(oldInput.value).toBe("")
    expect(confirm.disabled).toBe(true)
    expect((document.getElementById("newURL") as HTMLInputElement).value).toBe(replacement)

    await user.type(oldInput, "http://tracker.example.invalid/typed/announce")
    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledWith("http://tracker.example.invalid/typed/announce", replacement)
  })

  it.each([
    { name: "every instance answered", count: 3, disabled: false },
    { name: "an instance did not answer", count: undefined, disabled: true },
  ])("offers Convert only on a complete list: $name", ({ count, disabled }) => {
    render(
      <EditTrackerDialog
        open
        onOpenChange={() => {}}
        tracker="tracker.example.invalid"
        trackerURLs={[{ url: "http://tracker.example.invalid/announce", count }]}
        selectedHashes={[]}
        onConfirm={vi.fn()}
        onConvertHttpToHttps={vi.fn()}
      />
    )

    const convert = screen.getByRole("button", { name: "dialogs.editTracker.convertHttpToHttps" }) as HTMLButtonElement
    expect(convert.disabled).toBe(disabled)
  })
})
