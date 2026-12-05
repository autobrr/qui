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
          : opts && "name" in opts ? `${key}:${String(opts.name)}`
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

  it("shows only the labeled instance name on a result that is not routed", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({ status: "success", results: [{ instanceId: 1, instanceName: "lib", status: "added", class: "added", reason: "added", matchedTorrentName: "Cedar.Harbor.S01E01" }] })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(screen.getByText("runResult.instanceLabel").parentElement?.textContent).toBe("runResult.instanceLabellib")
    expect(container.textContent).not.toContain("route.")
    expect(container.textContent).not.toContain("runResult.matches")
  })

  it("names the instance that held the match and the Cross-seed instance on a routed add", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "success",
          results: [{
            instanceId: 1, instanceName: "lib", status: "added_hardlink", class: "added", reason: "added_hardlink", matchedTorrentName: "Cedar.Harbor.S01E01",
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
            instanceId: 1, instanceName: "lib", status: "crossseed_instance_cannot_see_data", class: "failed", reason: "crossseed_instance_cannot_see_data", message: "backend detail",
            crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
          }],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(container.textContent).toContain("crossseed:runResult.reasons.crossSeedCannotSee")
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
            { instanceId: 1, instanceName: "lib", indexerName: planted.indexer, title: planted.name, status: "added", class: "added", reason: "added", matchedTorrentHash: planted.hash, matchedTorrentName: planted.name },
            { instanceId: 1, instanceName: "lib", indexerName: planted.indexer, title: planted.name, status: "error", class: "failed", reason: "error", message: planted.message },
            { instanceId: 0, instanceName: "", indexerName: planted.indexer, title: planted.name, status: "download_failed", class: "failed", reason: "download_failed", message: `torrent download failed after 4 attempts: HTTP 500 from ${planted.tracker}` },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(container.textContent).toContain("lib")
    expect(plantedValuesIn(container.textContent)).toEqual([])
  })

  it("shows the labeled indexer once and hides the instance on exists and skipped results", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "success",
          results: [
            { instanceId: 0, instanceName: "", indexerName: "TrackerA", title: "Cedar.Harbor.S01E01", status: "no_match", class: "skipped", reason: "no_match" },
            { instanceId: 1, instanceName: "HiddenInst", indexerName: "TrackerC", title: "Cedar.Harbor.S01E02", status: "skipped_recheck", class: "skipped", reason: "skipped_recheck", crossSeedInstanceId: 2, crossSeedInstanceName: "HiddenRoute" },
            { instanceId: 1, instanceName: "HiddenExists", indexerName: "TrackerD", title: "Cedar.Harbor.S01E03", status: "exists", class: "exists", reason: "exists" },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(screen.getAllByText("TrackerA")).toHaveLength(1)
    expect(screen.getAllByText("TrackerC")).toHaveLength(1)
    expect(screen.getAllByText("TrackerD")).toHaveLength(1)
    expect(container.textContent).not.toContain("HiddenInst")
    expect(container.textContent).not.toContain("HiddenRoute")
    expect(container.textContent).not.toContain("HiddenExists")
    expect(container.textContent).not.toContain("runResult.instanceLabel")
  })

  it("distinguishes instance and indexer labels even when both share the same name", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "success",
          results: [
            { instanceId: 1, instanceName: "TrackerA", indexerName: "TrackerA", title: "Cedar.Harbor.S01E01.WEB", status: "added", class: "added", reason: "added", matchedTorrentName: "Cedar.Harbor.S01E01" },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(screen.getAllByText("TrackerA")).toHaveLength(2)
    expect(screen.getByText("runResult.indexerLabel").parentElement?.textContent).toBe("runResult.indexerLabelTrackerA")
    expect(screen.getByText("runResult.instanceLabel").parentElement?.textContent).toBe("runResult.instanceLabelTrackerA")
    expect(container.textContent).toContain("runResult.matches:Cedar.Harbor.S01E01")
  })

  it("groups results by Result class with a reason for each line, and lists an unmatched Feed item under Skipped", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "partial",
          results: [
            { instanceId: 0, instanceName: "", indexerName: "TrackerA", title: "Cedar.Harbor.S01E01", status: "no_match", class: "skipped", reason: "no_match", message: "no viable candidates" },
            { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E02", status: "added", class: "added", reason: "added" },
            { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E03", status: "alignment_failed", class: "stranded", reason: "alignment_failed" },
            { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E04", status: "download_failed", class: "failed", reason: "download_failed", message: "indexer said 500" },
            { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E05", status: "exists", class: "exists", reason: "exists" },
          ],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    const sections = Array.from(container.querySelectorAll("section"))
    expect(sections.map(section => section.querySelector("h4")?.textContent)).toEqual([
      "crossseed:runResult.classes.failed",
      "crossseed:runResult.classes.stranded",
      "crossseed:runResult.classes.added",
      "crossseed:runResult.classes.exists",
      "crossseed:runResult.classes.skipped",
    ])
    const skipped = sections[4]
    expect(skipped.textContent).toContain("Cedar.Harbor.S01E01")
    expect(skipped.textContent).toContain("crossseed:runResult.reasons.noMatch")
    expect(skipped.textContent).toContain("no viable candidates")
    expect(sections[0].textContent).toContain("crossseed:runResult.reasons.downloadFailed")
    expect(sections[0].textContent).toContain("indexer said 500")
    expect(sections[2].textContent).toContain("lib")
    expect(sections[3].textContent).not.toContain("lib")
  })

  it("shows the phrase of its class for a reason that this version does not know, in the only group", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem
        run={makeRun({
          status: "failed",
          results: [{ instanceId: 0, instanceName: "", title: "Cedar.Harbor.S01E01", status: "a_newer_status", class: "failed", reason: "unknown" }],
        })}
        formatDateValue={() => "just now"}
      />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(container.querySelectorAll("section")).toHaveLength(1)
    expect(container.querySelector("section")?.textContent).toContain("Cedar.Harbor.S01E01")
    expect(screen.getAllByText("crossseed:runResult.classes.failed").some(el => el.tagName === "SPAN")).toBe(true)
  })
})
