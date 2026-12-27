/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import "@/i18n"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"

import { ListFilter } from "./ListFilter"
import { useListFilter, useLocalListFilter, type ListFilterPick } from "./use-list-filter"

type Status = "applied" | "failed" | "skipped"

const LABELS: Record<Status, string> = { applied: "Applied", failed: "Failed", skipped: "Skipped" }

const RUNS: { name: string; status: Status }[] = [
  { name: "run-a", status: "applied" },
  { name: "run-b", status: "failed" },
  { name: "run-c", status: "failed" },
]

function Runs({ values, onPick }: { values: readonly Status[]; onPick?: (value: ListFilterPick<Status>) => void }) {
  const filter = useListFilter("kit-test-runs", values, { onPick })
  const [search, setSearch] = useState("")
  const searched = RUNS.filter(run => run.name.includes(search))
  const counts = (value: Status) => searched.filter(run => run.status === value).length
  return (
    <>
      <ListFilter filter={filter} label="Run status" options={values.map(value => ({ value, label: LABELS[value], count: counts(value) }))}>
        <input aria-label="Search runs" value={search} onChange={event => setSearch(event.target.value)} />
      </ListFilter>
      <button type="button" onClick={() => filter.set("all")}>Reset</button>
      <ul aria-label="Runs">
        {searched.filter(run => filter.matches(run.status)).map(run => <li key={run.name}>{run.name}</li>)}
      </ul>
    </>
  )
}

const ALL_VALUES: readonly Status[] = ["applied", "failed", "skipped"]

const tabNames = () => screen.getAllByRole("tab").map(tab => tab.textContent)
const picked = () => screen.getByRole("tab", { selected: true }).textContent
const shownRuns = () => screen.queryAllByRole("listitem").map(item => item.textContent)
const pick = (name: RegExp) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

describe("ListFilter", () => {
  it("names All after the field when the list gives a label for it", () => {
    render(<ListFilter filter={{ value: "all", settled: true, matches: () => true, set: vi.fn(), pick: vi.fn() }} label="Instance" allLabel="All instances" options={[{ value: "1", label: "Movies" }]} />)
    expect(tabNames()).toEqual(["All instances", "Movies"])
  })

  it("puts All first with the sum of the counts, keeps a value with no rows, and names the bar", () => {
    render(<Runs values={ALL_VALUES} />)

    expect(screen.getByRole("tablist", { name: "Run status" })).toBeTruthy()
    expect(tabNames()).toEqual(["All 3", "Applied 1", "Failed 2", "Skipped 0"])
    expect(picked()).toBe("All 3")
    expect(shownRuns()).toEqual(["run-a", "run-b", "run-c"])
  })

  it("shows only the rows of the one value that the user picks, and calls onPick for a pick but not for a reset", () => {
    const onPick = vi.fn()
    render(<Runs values={ALL_VALUES} onPick={onPick} />)

    pick(/^Failed/)
    expect(picked()).toBe("Failed 2")
    expect(shownRuns()).toEqual(["run-b", "run-c"])
    expect(onPick).toHaveBeenLastCalledWith("failed")

    pick(/^Applied/)
    expect(picked()).toBe("Applied 1")
    expect(shownRuns()).toEqual(["run-a"])

    fireEvent.click(screen.getByRole("button", { name: "Reset" }))
    expect(picked()).toBe("All 3")
    expect(shownRuns()).toEqual(["run-a", "run-b", "run-c"])
    expect(onPick).toHaveBeenCalledTimes(2)
  })

  it("opens on the last pick after a remount", () => {
    const { unmount } = render(<Runs values={ALL_VALUES} />)
    pick(/^Failed/)
    unmount()

    render(<Runs values={ALL_VALUES} />)
    expect(picked()).toBe("Failed 2")
    expect(shownRuns()).toEqual(["run-b", "run-c"])
  })

  it("opens on All when the saved pick is no longer a value of the list", () => {
    const { unmount } = render(<Runs values={ALL_VALUES} />)
    pick(/^Skipped/)
    unmount()

    render(<Runs values={["applied", "failed"]} />)
    expect(tabNames()).toEqual(["All 3", "Applied 1", "Failed 2"])
    expect(picked()).toBe("All 3")
    expect(shownRuns()).toEqual(["run-a", "run-b", "run-c"])
  })

  it("keeps a control passed to the bar working beside the tabs, so a search there narrows the counts and the rows", () => {
    render(<Runs values={ALL_VALUES} />)
    pick(/^Failed/)

    fireEvent.change(screen.getByRole("textbox", { name: "Search runs" }), { target: { value: "run-c" } })
    expect(tabNames()).toEqual(["All 1", "Applied 0", "Failed 1", "Skipped 0"])
    expect(picked()).toBe("Failed 1")
    expect(shownRuns()).toEqual(["run-c"])
  })

  it("takes no pick until the saved settings have loaded, without dimming the tabs, then opens on the pick that the server saved", () => {
    _resetClientSettingsForTests()
    render(<Runs values={ALL_VALUES} />)

    expect(screen.getByRole("tab", { name: /^Applied/ }).hasAttribute("disabled")).toBe(false)
    pick(/^Applied/)
    expect(picked()).toBe("All 3")

    const server = { "qui-list-filter:kit-test-runs": JSON.stringify("failed") }
    act(() => {
      applyServerSettings(server)
      seedAndMarkReady(server)
    })
    expect(picked()).toBe("Failed 2")

    pick(/^Applied/)
    expect(picked()).toBe("Applied 1")
    expect(shownRuns()).toEqual(["run-a"])
  })

  it("shows the pick as a dropdown with every value and its count when the tabs do not fit their row, and keeps the pick", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(500)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300)
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView")
    })
    const { unmount } = render(<Runs values={ALL_VALUES} />)

    expect(screen.queryByRole("tab")).toBeNull()
    const dropdown = screen.getByRole("combobox", { name: "Run status" })
    expect(dropdown.textContent).toBe("All 3")

    fireEvent.keyDown(dropdown, { key: "ArrowDown" })
    expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual(["All 3", "Applied 1", "Failed 2", "Skipped 0"])
    fireEvent.click(screen.getByRole("option", { name: "Failed 2" }))
    expect(screen.getByRole("combobox", { name: "Run status" }).textContent).toBe("Failed 2")
    expect(shownRuns()).toEqual(["run-b", "run-c"])

    unmount()
    render(<Runs values={ALL_VALUES} />)
    expect(screen.getByRole("combobox", { name: "Run status" }).textContent).toBe("Failed 2")
  })

  it("shows the All count that the list gives when the values overlap or leave rows out", () => {
    function Overlap() {
      const filter = useListFilter("kit-test-overlap", ["applied", "failed"] as const)
      return <ListFilter filter={filter} label="Runs" allCount={10} options={[{ value: "applied", label: "Applied", count: 3 }, { value: "failed", label: "Failed", count: 2 }]} />
    }
    render(<Overlap />)

    expect(tabNames()).toEqual(["All 10", "Applied 3", "Failed 2"])
  })

  it("opens a local filter on All after each remount and saves no pick", () => {
    function Local({ onPick }: { onPick?: (value: ListFilterPick<Status>) => void }) {
      const filter = useLocalListFilter<Status>({ onPick })
      return <ListFilter filter={filter} label="Run status" options={ALL_VALUES.map(value => ({ value, label: LABELS[value] }))} />
    }
    const onPick = vi.fn()
    const { unmount } = render(<Local onPick={onPick} />)
    pick(/^Failed/)
    expect(picked()).toBe("Failed")
    expect(onPick).toHaveBeenCalledWith("failed")
    unmount()

    render(<Local />)
    expect(picked()).toBe("All")
    expect(Object.keys(localStorage).filter(key => key.startsWith("qui-list-filter"))).toEqual([])
  })
})
