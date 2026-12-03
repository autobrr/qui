/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { planWorkflowImport, sendWorkflowImport, type ImportStep } from "@/lib/workflow-import"
import { describe, expect, it } from "vitest"

const target = { instanceId: 7, takenNames: [] as string[] }

function source(label: string, value: unknown) {
  return { label, text: JSON.stringify(value) }
}

function workflow(name: string, extra: Record<string, unknown> = {}) {
  return { name, trackerPattern: "*", conditions: { schemaVersion: "1" }, ...extra }
}

function creates(steps: ImportStep[]) {
  return steps.flatMap(step => step.kind === "create" ? [step] : [])
}

describe("planWorkflowImport", () => {
  it("turns one workflow into one turned-off create request on the target", () => {
    const steps = planWorkflowImport([source("tidy.json", workflow("Tidy up", { enabled: true }))], target)

    expect(steps).toEqual([{
      kind: "create",
      source: "tidy.json",
      name: "Tidy up",
      instanceId: 7,
      payload: { name: "Tidy up", trackerPattern: "*", conditions: { schemaVersion: "1" }, enabled: false },
      notes: [],
    }])
  })

  it("keeps the order of a list and of the sources", () => {
    const steps = planWorkflowImport([
      source("a.json", [workflow("First"), workflow("Second")]),
      { label: "pasted", text: JSON.stringify(workflow("Third")) },
    ], target)

    expect(steps.map(step => [step.source, step.name])).toEqual([["a.json", "First"], ["a.json", "Second"], ["pasted", "Third"]])
  })

  it("sends enabled false for every workflow, also when the file says true", () => {
    const steps = planWorkflowImport([source("a.json", [workflow("On", { enabled: true }), workflow("Off", { enabled: false }), workflow("Unset")])], target)

    expect(creates(steps).map(step => step.payload.enabled)).toEqual([false, false, false])
  })

  it("makes JSON that does not parse one failed line with the problem", () => {
    const steps = planWorkflowImport([{ label: "broken.json", text: "{ \"name\": " }, source("ok.json", workflow("Fine"))], target)

    expect(steps[0]).toMatchObject({ kind: "failed", source: "broken.json", name: null, problem: "invalidJson" })
    expect(steps[0].kind === "failed" && steps[0].detail).toBeTruthy()
    expect(steps[1]).toMatchObject({ kind: "create", name: "Fine" })
  })

  it.each([
    ["a number", 42, "wrongShape"],
    ["null", null, "wrongShape"],
    ["a string", "hello", "wrongShape"],
    ["an object without a name", { conditions: { schemaVersion: "1" } }, "missingName"],
    ["an object without conditions", { name: "No conditions" }, "missingConditions"],
    ["an empty list", [], "emptyList"],
  ])("makes %s one failed line", (_, value, problem) => {
    expect(planWorkflowImport([source("odd.json", value)], target)).toEqual([
      { kind: "failed", source: "odd.json", name: typeof value === "object" && value !== null && "name" in value ? value.name : null, item: null, problem },
    ])
  })

  it("makes a file that could not be read one failed line with the reason", () => {
    const steps = planWorkflowImport([{ label: "gone.json", text: "", readError: "The file could not be read" }, source("ok.json", workflow("Fine"))], target)

    expect(steps).toEqual([
      { kind: "failed", source: "gone.json", name: null, item: null, problem: "unreadable", detail: "The file could not be read" },
      expect.objectContaining({ kind: "create", name: "Fine" }),
    ])
  })

  it("makes a bad list item one failed line and imports the other items", () => {
    const steps = planWorkflowImport([source("list.json", [workflow("Good one"), "not a workflow", { name: "Half", trackerPattern: "*" }, workflow("Good two")])], target)

    expect(steps).toEqual([
      expect.objectContaining({ kind: "create", name: "Good one" }),
      { kind: "failed", source: "list.json", name: null, item: 2, problem: "notObject" },
      { kind: "failed", source: "list.json", name: "Half", item: 3, problem: "missingConditions" },
      expect.objectContaining({ kind: "create", name: "Good two" }),
    ])
  })

  it("drops each top-level key that starts with _ and notes it", () => {
    const [step] = planWorkflowImport([source("community.json", workflow("Shared", { _slug: "shared", _author: "someone", conditions: { schemaVersion: "1", _keep: true } }))], target)

    expect(step).toMatchObject({
      kind: "create",
      payload: { name: "Shared", trackerPattern: "*", conditions: { schemaVersion: "1", _keep: true }, enabled: false },
      notes: [{ kind: "droppedKey", key: "_slug" }, { kind: "droppedKey", key: "_author" }],
    })
    expect(step.kind === "create" && Object.keys(step.payload)).not.toContain("_slug")
  })

  it("drops the incoming sortOrder", () => {
    const [step] = planWorkflowImport([source("a.json", workflow("Sorted", { sortOrder: 3 }))], target)

    expect(step.kind === "create" && "sortOrder" in step.payload).toBe(false)
  })

  it.each([
    ["exportToInstance", { enabled: true, targetInstanceId: 2, savePath: "/data" }],
    ["transferToInstance", { enabled: true, targetInstanceId: 3, savePath: "/data" }],
    ["externalProgram", { enabled: true, programId: 4 }],
  ])("turns off an enabled %s action and notes it", (action, value) => {
    const [step] = planWorkflowImport([source("a.json", workflow("Sends", { conditions: { schemaVersion: "1", [action]: value } }))], target)

    expect(step).toMatchObject({
      kind: "create",
      payload: { conditions: { [action]: { ...value, enabled: false } } },
      notes: [{ kind: "actionOff", action }],
    })
  })

  it("leaves a turned-off target or program action as it is, with no note", () => {
    const conditions = { schemaVersion: "1", transferToInstance: { enabled: false, targetInstanceId: 3, savePath: "/data" }, externalProgram: { enabled: false, programId: 4 } }
    const [step] = planWorkflowImport([source("a.json", workflow("Quiet", { conditions }))], target)

    expect(step).toMatchObject({ kind: "create", payload: { conditions }, notes: [] })
  })

  it("renames a name taken on the target, compared without case, through the (imported) chain", () => {
    const steps = planWorkflowImport(
      [source("a.json", [workflow("Tidy up"), workflow("Clean"), workflow("fresh")])],
      { instanceId: 7, takenNames: ["TIDY UP", "clean", "Clean (Imported)", "clean (imported 2)"] }
    )

    expect(creates(steps).map(step => [step.name, step.payload.name])).toEqual([
      ["Tidy up", "Tidy up (imported)"],
      ["Clean", "Clean (imported 3)"],
      ["fresh", "fresh"],
    ])
  })

  it("counts a name imported earlier in the same import as taken", () => {
    const steps = planWorkflowImport([source("a.json", [workflow("Twin"), workflow("twin")]), source("b.json", workflow("TWIN"))], target)

    expect(creates(steps).map(step => step.payload.name)).toEqual(["Twin", "twin (imported)", "TWIN (imported 2)"])
  })
})

describe("sendWorkflowImport", () => {
  it("sends the creates one at a time in file order and lists one line per workflow", async () => {
    const steps = planWorkflowImport([
      source("a.json", [workflow("One"), workflow("Two", { _slug: "two" }), workflow("Taken")]),
      { label: "bad.json", text: "nope" },
      source("c.json", workflow("Refused")),
    ], { instanceId: 7, takenNames: ["taken"] })

    const sent: string[] = []
    let inFlight = 0
    let maxInFlight = 0
    const lines = await sendWorkflowImport(steps, async (instanceId, payload) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      sent.push(`${instanceId}:${payload.name}`)
      await Promise.resolve()
      inFlight--
      if (payload.name === "Refused") throw new Error("conditions.pause: mixed conditions")
    })

    expect(sent).toEqual(["7:One", "7:Two", "7:Taken (imported)", "7:Refused"])
    expect(maxInFlight).toBe(1)
    expect(lines).toEqual([
      { status: "imported", source: "a.json", name: "One", newName: null, notes: [] },
      { status: "imported", source: "a.json", name: "Two", newName: null, notes: [{ kind: "droppedKey", key: "_slug" }] },
      { status: "imported", source: "a.json", name: "Taken", newName: "Taken (imported)", notes: [] },
      { status: "failed", source: "bad.json", name: null, item: null, problem: "invalidJson", detail: expect.any(String) },
      { status: "failed", source: "c.json", name: "Refused", item: null, problem: "server", detail: "conditions.pause: mixed conditions" },
    ])
  })
})
