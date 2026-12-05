/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { defaultPartTarget, planWorkflowImport, readImportInputs, sendWorkflowImport, type ImportStep, type ImportTarget, type PartTarget } from "@/lib/workflow-import"
import { ruleFileName } from "@/lib/workflow-rule-file"
import { describe, expect, it, vi } from "vitest"

function onInstance(instanceId: number, takenNames: string[] = []) {
  return { plain: instanceId, parts: {}, takenNames: new Map([[instanceId, takenNames]]) }
}

const target = onInstance(7)

function source(label: string, value: unknown, id = label) {
  return { id, label, text: JSON.stringify(value) }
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
      target: 7,
      payload: { name: "Tidy up", trackerPattern: "*", conditions: { schemaVersion: "1" }, enabled: false },
      notes: [],
    }])
  })

  it("keeps the order of a list and of the sources", () => {
    const steps = planWorkflowImport([
      source("a.json", [workflow("First"), workflow("Second")]),
      { id: "pasted", label: "pasted", text: JSON.stringify(workflow("Third")) },
    ], target)

    expect(steps.map(step => step.kind === "create" ? [step.source, step.name] : step.kind)).toEqual([["a.json", "First"], ["a.json", "Second"], ["pasted", "Third"]])
  })

  it("sends enabled false for every workflow, also when the file says true", () => {
    const steps = planWorkflowImport([source("a.json", [workflow("On", { enabled: true }), workflow("Off", { enabled: false }), workflow("Unset")])], target)

    expect(creates(steps).map(step => step.payload.enabled)).toEqual([false, false, false])
  })

  it("makes JSON that does not parse one failed line with the problem", () => {
    const steps = planWorkflowImport([{ id: "broken.json", label: "broken.json", text: "{ \"name\": " }, source("ok.json", workflow("Fine"))], target)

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
    const steps = planWorkflowImport([{ id: "gone.json", label: "gone.json", text: "", readError: "The file could not be read" }, source("ok.json", workflow("Fine"))], target)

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
      onInstance(7, ["TIDY UP", "clean", "Clean (Imported)", "clean (imported 2)"])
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

describe("Rule file import", () => {
  const instances = [{ id: 1, name: "Main" }, { id: 2, name: "archive" }, { id: 3, name: "box" }, { id: 4, name: "BOX" }]

  function ruleFile(parts: Record<string, unknown[]>, extra: Record<string, unknown> = {}) {
    return { quiWorkflows: 1, ...extra, instances: Object.entries(parts).map(([name, workflows]) => ({ name, workflows })) }
  }

  function planParts(sources: { id: string; label: string; text: string }[], picks: PartTarget[], takenNames: [ImportTarget, string[]][] = [], plain: number | null = null) {
    const parts = Object.fromEntries(readImportInputs(sources).parts.map((part, index) => [part.key, picks[index]]))
    return planWorkflowImport(sources, { plain, parts, takenNames: new Map(takenNames) })
  }

  it("lists one part per instance of a Rule file with its workflow count, and needs no plain target", () => {
    const inputs = readImportInputs([source("export.json", ruleFile({ main: [workflow("A"), workflow("B")], spare: [] }))])

    expect(inputs.needsPlainTarget).toBe(false)
    expect(inputs.hasRuleFile).toBe(true)
    expect(inputs.parts.map(part => [part.source, part.part, part.count])).toEqual([
      ["export.json", { kind: "instance", index: 0, name: "main" }, 2],
      ["export.json", { kind: "instance", index: 1, name: "spare" }, 0],
    ])
  })

  it("keeps the pick of a pasted part when a file is chosen beside it", () => {
    const pasted = { id: "paste", label: "Pasted JSON", text: JSON.stringify(ruleFile({ main: [workflow("From paste")] })) }
    const [pastedPart] = readImportInputs([pasted]).parts
    const file = source("other.json", ruleFile({ main: [workflow("From file")] }))

    const steps = planWorkflowImport([file, pasted], { plain: null, parts: { [pastedPart.key]: 2 }, takenNames: new Map() })

    expect(steps.map(step => step.kind === "create" ? [step.target, step.name] : step.kind)).toEqual(["skipped", [2, "From paste"]])
  })

  it("lets two files with the same name send their parts to different targets", () => {
    const sources = [
      source("qui-workflows-2026-12-03.json", ruleFile({ main: [workflow("From host A")] }), "file-1"),
      source("qui-workflows-2026-12-03.json", ruleFile({ main: [workflow("From host B")] }), "file-2"),
    ]

    const steps = planParts(sources, [1, 2])

    expect(new Set(readImportInputs(sources).parts.map(part => part.key)).size).toBe(2)
    expect(creates(steps).map(step => [step.target, step.name])).toEqual([[1, "From host A"], [2, "From host B"]])
  })

  it.each([
    ["the one instance whose name matches in another case", "main", 1],
    ["Skip when two instances share the name", "box", "skip"],
    ["Skip when no instance has the name", "old seedbox", "skip"],
  ])("starts a part on %s", (_, name, expected) => {
    expect(defaultPartTarget({ kind: "instance", index: 0, name }, instances)).toBe(expected)
  })

  it("makes a part on Skip one skipped line with its workflow count and sends nothing from it", () => {
    const steps = planParts([source("export.json", ruleFile({ gone: [workflow("A"), workflow("B")], main: [workflow("C")] }))], ["skip", 1])

    expect(steps).toEqual([
      { kind: "skipped", source: "export.json", reason: { kind: "part", part: { kind: "instance", index: 0, name: "gone" }, count: 2 } },
      expect.objectContaining({ kind: "create", target: 1, name: "C" }),
    ])
  })

  it("clashes names only within each target", () => {
    const steps = planParts(
      [source("export.json", ruleFile({ main: [workflow("Tidy"), workflow("Tidy")], archive: [workflow("Tidy")] }))],
      [1, 2],
      [[1, []], [2, []]]
    )

    expect(creates(steps).map(step => [step.target, step.payload.name])).toEqual([[1, "Tidy"], [1, "Tidy (imported)"], [2, "Tidy"]])
  })

  it("renames against the names already on each target", () => {
    const steps = planParts([source("export.json", ruleFile({ main: [workflow("Tidy")], archive: [workflow("Tidy")] }))], [1, 2], [[1, []], [2, ["tidy"]]])

    expect(creates(steps).map(step => [step.target, step.payload.name])).toEqual([[1, "Tidy"], [2, "Tidy (imported)"]])
  })

  it.each([2, 0, "1"])("makes a Rule file of version %j one failed line made by a newer qui", version => {
    const steps = planParts([source("future.json", { ...ruleFile({ main: [workflow("A")] }), quiWorkflows: version })], [1])

    expect(steps).toEqual([{ kind: "failed", source: "future.json", name: null, item: null, problem: "newerVersion" }])
  })

  it("makes an unknown top-level key one skipped line that names it, and imports the parts", () => {
    const steps = planParts([source("export.json", ruleFile({ main: [workflow("A")] }, { programs: [] }))], [1])

    expect(steps).toEqual([
      { kind: "skipped", source: "export.json", reason: { kind: "unknownKey", key: "programs" } },
      expect.objectContaining({ kind: "create", name: "A" }),
    ])
  })

  it("lists the global part as a part that starts on Global", () => {
    const sources = [source("export.json", ruleFile({ main: [workflow("A")] }, { global: [workflow("Everywhere"), workflow("Also")] }))]
    const [globalPart, mainPart] = readImportInputs(sources).parts

    expect([globalPart.part, globalPart.count]).toEqual([{ kind: "global" }, 2])
    expect(defaultPartTarget(globalPart.part, instances)).toBe("global")
    expect(mainPart.part).toEqual({ kind: "instance", index: 0, name: "main" })
  })

  it("sends the global part to Global in file order, turned off", () => {
    const steps = planParts(
      [source("export.json", ruleFile({ main: [workflow("A")] }, { global: [workflow("Everywhere", { enabled: true }), workflow("Also")] }))],
      ["global", 1]
    )

    expect(creates(steps).map(step => [step.target, step.name, step.payload.enabled])).toEqual([["global", "Everywhere", false], ["global", "Also", false], [1, "A", false]])
  })

  it("sends the global part to an instance or skips it when the user picks that", () => {
    const file = source("export.json", ruleFile({}, { global: [workflow("Everywhere")] }))

    expect(creates(planParts([file], [3])).map(step => [step.target, step.name])).toEqual([[3, "Everywhere"]])
    expect(planParts([file], ["skip"])).toEqual([{ kind: "skipped", source: "export.json", reason: { kind: "part", part: { kind: "global" }, count: 1 } }])
  })

  it("clashes a name in Global only with the names in Global", () => {
    const steps = planParts(
      [source("export.json", ruleFile({ main: [workflow("Tidy"), workflow("Clean")] }, { global: [workflow("Tidy"), workflow("Clean")] }))],
      ["global", 1],
      [["global", ["clean"]], [1, []]]
    )

    expect(creates(steps).map(step => [step.target, step.payload.name])).toEqual([
      ["global", "Tidy"],
      ["global", "Clean (imported)"],
      [1, "Tidy"],
      [1, "Clean"],
    ])
  })

  it("takes Global as the target of plain workflows", () => {
    const steps = planWorkflowImport([source("one.json", workflow("Everywhere"))], { plain: "global", parts: {}, takenNames: new Map([["global", ["everywhere"]]]) })

    expect(creates(steps).map(step => [step.target, step.payload.name])).toEqual([["global", "Everywhere (imported)"]])
  })

  it("makes a global key that is not a list one failed line and imports the parts", () => {
    const steps = planParts([source("export.json", ruleFile({ main: [workflow("A")] }, { global: { name: "Everywhere" } }))], [1])

    expect(steps).toEqual([
      { kind: "failed", source: "export.json", name: null, item: null, problem: "globalNotList" },
      expect.objectContaining({ kind: "create", name: "A" }),
    ])
  })

  it("makes a part without a name or a workflow list one failed line and imports the other parts", () => {
    const file = { quiWorkflows: 1, instances: [{ workflows: [] }, { name: "main", workflows: [workflow("A")] }] }
    const sources = [source("export.json", file)]

    expect(readImportInputs(sources).parts.map(part => part.part)).toEqual([{ kind: "instance", index: 1, name: "main" }])
    expect(planParts(sources, [1])).toEqual([
      { kind: "failed", source: "export.json", name: null, item: 1, problem: "notPart" },
      expect.objectContaining({ kind: "create", name: "A" }),
    ])
  })

  it("needs a plain target and imports plain workflows into it beside the parts of a Rule file", () => {
    const sources = [source("export.json", ruleFile({ main: [workflow("A")] })), source("one.json", workflow("B"))]
    const steps = planParts(sources, [1], [], 2)

    expect(readImportInputs(sources)).toMatchObject({ needsPlainTarget: true, hasRuleFile: true })
    expect(creates(steps).map(step => [step.target, step.name])).toEqual([[1, "A"], [2, "B"]])
  })
})

describe("ruleFileName", () => {
  it("names the file after the local date", () => {
    vi.stubEnv("TZ", "Pacific/Auckland")

    expect(ruleFileName(new Date(2026, 11, 3, 8, 0))).toBe("qui-workflows-2026-12-03.json")
  })
})

describe("sendWorkflowImport", () => {
  it("sends the creates one at a time in file order and lists one line per workflow", async () => {
    const steps = planWorkflowImport([
      source("a.json", [workflow("One"), workflow("Two", { _slug: "two" }), workflow("Taken")]),
      { id: "bad.json", label: "bad.json", text: "nope" },
      source("c.json", workflow("Refused")),
    ], onInstance(7, ["taken"]))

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
      { status: "imported", source: "a.json", target: 7, name: "One", newName: null, notes: [] },
      { status: "imported", source: "a.json", target: 7, name: "Two", newName: null, notes: [{ kind: "droppedKey", key: "_slug" }] },
      { status: "imported", source: "a.json", target: 7, name: "Taken", newName: "Taken (imported)", notes: [] },
      { status: "failed", source: "bad.json", target: null, name: null, item: null, problem: "invalidJson", detail: expect.any(String) },
      { status: "failed", source: "c.json", target: 7, name: "Refused", item: null, problem: "server", detail: "conditions.pause: mixed conditions" },
    ])
  })

  it("counts each create as done, also a refused one", async () => {
    const steps = planWorkflowImport([
      source("a.json", [workflow("One"), workflow("Refused")]),
      { id: "bad.json", label: "bad.json", text: "nope" },
    ], onInstance(7, []))

    const progress: string[] = []
    await sendWorkflowImport(steps, async (_instanceId, payload) => {
      if (payload.name === "Refused") throw new Error("refused")
    }, (done, total) => progress.push(`${done}/${total}`))

    expect(progress).toEqual(["0/2", "1/2", "2/2"])
  })
})
