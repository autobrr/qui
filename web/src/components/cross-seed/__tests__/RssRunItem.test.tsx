/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactElement } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { CrossSeedRun } from "@/types"

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, opts?: Record<string, unknown>) =>
        opts && "message" in opts ? `${key}:${String(opts.message)}`
          : opts && "crossSeed" in opts ? `${key}:${String(opts.source)}->${String(opts.crossSeed)}` : key,
    }),
  }
})

const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognitoState.on ? on : off }
})

import { planted, plantedValuesIn } from "@/test/planted"
import { RSSRunItem } from "../RssRunItem"

function makeRun(overrides: Partial<CrossSeedRun> = {}): CrossSeedRun {
  return {
    id: 1,
    triggeredBy: "auto",
    mode: "auto",
    status: "failed",
    startedAt: "2026-01-01T00:00:00Z",
    totalFeedItems: 0,
    candidatesFound: 0,
    crossSeedsAdded: 0,
    candidatesFailed: 0,
    candidatesSkipped: 0,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  }
}

const touchWindow = window as Window & { ontouchstart?: unknown }

beforeEach(() => {
  delete touchWindow.ontouchstart
})

afterEach(() => {
  incognitoState.on = false
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  cleanup()
})

function renderWithTooltips(ui: ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>)
}

describe("RSSRunItem", () => {
  it("shows the full run error in a tooltip when the error is cut off", () => {
    const message = "all indexers unreachable"
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50)
    renderWithTooltips(
      <RSSRunItem run={makeRun({ errorMessage: message })} formatDateValue={() => "just now"} />
    )

    fireEvent.focus(screen.getByText(`automation.runError:${message}`))
    expect(screen.getByRole("tooltip").textContent).toContain(`automation.runError:${message}`)
  })

  it("shows the full cut-off run error on a tap on a phone, also when the run has no results to open", () => {
    touchWindow.ontouchstart = null
    const message = "all indexers unreachable"
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50)
    renderWithTooltips(
      <RSSRunItem run={makeRun({ errorMessage: message })} formatDateValue={() => "just now"} />
    )

    const error = screen.getByText(`automation.runError:${message}`)
    fireEvent.pointerDown(error, { pointerType: "touch" })
    fireEvent.pointerUp(error, { pointerType: "touch" })
    fireEvent.click(error)

    expect(screen.getByRole("tooltip").textContent).toContain(`automation.runError:${message}`)
  })

  it("renders no error span when the run has no errorMessage", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success" })} formatDateValue={() => "just now"} />
    )

    expect(container.textContent).not.toContain("automation.runError")
  })

  it("shows only the instance name on a result that is not routed", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({ status: "success", results: [{ instanceId: 1, instanceName: "lib", success: true, status: "added", matchedTorrentName: "Cedar.Harbor.S01E01" }] })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(screen.getByText("lib").closest("[data-slot=badge]")?.textContent).toBe("lib")
    expect(container.textContent).not.toContain("route.")
  })

  it("names the instance that held the match and the Cross-seed instance on a routed add", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "success",
          results: [{
            instanceId: 1, instanceName: "lib", success: true, status: "added_hardlink", matchedTorrentName: "Cedar.Harbor.S01E01",
            crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
          }],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(container.textContent).toContain("crossseed:route.foundOnAddedTo:lib->seeds")
  })

  it("labels the status of a failed routed add", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "partial",
          results: [{
            instanceId: 1, instanceName: "lib", success: false, status: "crossseed_instance_cannot_see_data", message: "backend detail",
            crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
          }],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(container.textContent).toContain("crossseed:routeStatus.cannotSeeData")
    expect(container.textContent).toContain("backend detail")
    expect(container.textContent).toContain("crossseed:route.foundOnRoutedTo:lib->seeds")
  })

  it("shows no planted torrent name, indexer or failure message in incognito mode", () => {
    incognitoState.on = true
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "partial",
          errorMessage: planted.message,
          results: [
            { instanceId: 1, instanceName: "lib", indexerName: planted.indexer, success: true, status: "added", matchedTorrentHash: planted.hash, matchedTorrentName: planted.name },
            { instanceId: 1, instanceName: "lib", indexerName: planted.indexer, success: false, status: "failed", message: planted.message },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(container.textContent).toContain("lib")
    expect(plantedValuesIn(container.textContent)).toEqual([])
  })

  it("renders only the indexer badge once for non-instance results", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "success",
          results: [
            { instanceId: 0, instanceName: "", indexerName: "TrackerA", success: false, status: "no_match", message: "No matching torrents for Cedar.Harbor.S01E01" },
            { instanceId: 0, instanceName: "TrackerB", indexerName: "TrackerB", success: false, status: "no_match", message: "No matching torrents for Cedar.Harbor.S01E02" },
            { instanceId: 0, instanceName: "", indexerName: "TrackerC", success: true, status: "dry-run", message: "Dry run: 1 viable candidates" },
            { instanceId: 0, instanceName: "TrackerD", indexerName: "TrackerD", success: true, status: "dry-run", message: "Dry run: 1 viable candidates" },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(screen.getAllByText("TrackerA")).toHaveLength(1)
    expect(screen.getAllByText("TrackerB")).toHaveLength(1)
    expect(screen.getAllByText("TrackerC")).toHaveLength(1)
    expect(screen.getAllByText("TrackerD")).toHaveLength(1)
    const badges = Array.from(container.querySelectorAll("[data-slot=badge]")).map(el => el.textContent)
    expect(badges).not.toContain("")
  })

  it("keeps both instance and indexer badges when an instance result has an instanceId", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "success",
          results: [
            { instanceId: 1, instanceName: "TrackerA", indexerName: "TrackerA", success: true, status: "added", matchedTorrentName: "Cedar.Harbor.S01E01" },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(screen.getAllByText("TrackerA")).toHaveLength(2)
  })
})
