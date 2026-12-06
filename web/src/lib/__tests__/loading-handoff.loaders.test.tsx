/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

import { ListPlaceholder, TablePlaceholder } from "@/components/kit/Placeholder"
import { AddStage } from "@/components/layout/AddRouteStates"
import { SidebarNoInstances } from "@/components/layout/SidebarNoInstances"
import { CopyGroupingNote } from "@/components/torrents/CopyGroupingNote"
import { PieceBar } from "@/components/torrents/details/PieceBar"
import { LoadingTorrents } from "@/components/torrents/table/LoadingTorrents"
import { TorrentTableSkeleton } from "@/components/torrents/table/TorrentTableSkeleton"
import { LoadingNote } from "@/components/ui/loading-note"
import { Skeleton } from "@/components/ui/skeleton"
import "@/i18n"
import { trackPageLoader } from "@/lib/loading-handoff"
import { loadingClock } from "@/test/loadingClock"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const animatedPart: { name: string; loader: ReactNode; part: (container: HTMLElement) => Element | null | undefined }[] = [
  { name: "a bar", loader: <Skeleton />, part: (container) => container.firstElementChild },
  { name: "a list placeholder", loader: <ListPlaceholder />, part: (container) => container.firstElementChild },
  { name: "a table placeholder", loader: <TablePlaceholder />, part: (container) => container.firstElementChild },
  { name: "a row of the torrent table skeleton", loader: <TorrentTableSkeleton columns={[{ id: "name", size: 200 }]} viewMode="normal" minWidth={200} />, part: (container) => container.querySelector("[data-slot=skeleton]")?.parentElement },
  { name: "a compact row of the torrent table skeleton", loader: <TorrentTableSkeleton columns={[]} viewMode="compact" minWidth={0} />, part: (container) => container.querySelector("[data-slot=skeleton]")?.parentElement },
  { name: "a step of the add page", loader: <AddStage label="Signing in" />, part: (container) => container.firstElementChild },
  { name: "the status text of the torrent list", loader: <LoadingTorrents />, part: (container) => container.firstElementChild },
  { name: "a loading note", loader: <LoadingNote>Loading</LoadingNote>, part: (container) => container.firstElementChild },
  { name: "the instance rows of the sidebar", loader: <SidebarNoInstances pending hasInstances={false} iconOnly={false} />, part: (container) => container.firstElementChild },
  { name: "the piece bar", loader: <PieceBar pieceStates={undefined} isLoading />, part: (container) => container.firstElementChild },
  { name: "the grouping note of the torrent list", loader: <CopyGroupingNote />, part: (container) => container.firstElementChild },
]

it.each(animatedPart)("goes on with the wait of the page loader before it in $name", ({ loader, part }) => {
  const clock = loadingClock()
  const hidePageLoader = trackPageLoader(document.body)
  clock.after(900)

  const { container } = render(loader)
  hidePageLoader?.()

  expect((part(container) as HTMLElement).style.getPropertyValue("--loading-age")).toBe("900ms")
})

it("goes on with the wait in a placeholder that takes the place of another one after the page loader left", () => {
  const clock = loadingClock()
  const hidePageLoader = trackPageLoader(document.body)
  clock.after(200)
  const { container, rerender } = render(<ListPlaceholder />)
  hidePageLoader?.()
  clock.after(2000)

  rerender(<TablePlaceholder />)

  expect((container.firstElementChild as HTMLElement).style.getPropertyValue("--loading-age")).toBe("2000ms")
})

it("goes on with the wait in a bar that takes the place of a loading note after the page loader left", () => {
  const clock = loadingClock()
  const hidePageLoader = trackPageLoader(document.body)
  clock.after(200)
  const { container, rerender } = render(<LoadingNote>Loading</LoadingNote>)
  hidePageLoader?.()
  clock.after(2000)

  rerender(<Skeleton />)

  expect((container.firstElementChild as HTMLElement).style.getPropertyValue("--loading-age")).toBe("2000ms")
})

it("goes on with the wait in a bar that takes the place of the piece bar after the page loader left", () => {
  const clock = loadingClock()
  const hidePageLoader = trackPageLoader(document.body)
  clock.after(200)
  const { container, rerender } = render(<PieceBar pieceStates={undefined} isLoading />)
  hidePageLoader?.()
  clock.after(2000)

  rerender(<Skeleton />)

  expect((container.firstElementChild as HTMLElement).style.getPropertyValue("--loading-age")).toBe("2000ms")
})

it("starts its own wait in a bar that follows the last placeholder by more than the handoff time", () => {
  const clock = loadingClock()
  const first = render(<ListPlaceholder />)
  clock.after(2000)
  first.unmount()
  clock.after(2400)

  const { container } = render(<Skeleton />)

  expect(container.firstElementChild?.hasAttribute("style")).toBe(false)
})

it("starts its own wait in a bar that follows no page loader", () => {
  loadingClock()

  const { container } = render(<Skeleton />)

  expect(container.firstElementChild?.hasAttribute("style")).toBe(false)
})
