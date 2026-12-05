/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { TorrentTracker } from "@/types"
import { render } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { TrackersTable } from "./TrackersTable"

vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [true, () => {}] }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => ({ data: undefined }) }))

it("hides the tracker and its message in desktop details in incognito mode", () => {
  const trackers = [{ url: "https://tracker.planted.invalid/announce", status: 4, num_peers: 0, num_seeds: 0, num_leeches: 0, num_downloaded: 0, msg: "Unregistered at planted" }] as TorrentTracker[]
  const { container } = render(<TrackersTable trackers={trackers} loading={false} />, { wrapper: TooltipProvider })

  expect(container.textContent).not.toContain("planted")
  expect(container.textContent).toContain("Tracker message hidden in incognito mode")
})
