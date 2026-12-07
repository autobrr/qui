/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { EMPTY_IMPORT_INPUTS, mergeImportInputs, planWorkflowImport, readImportInputs, summarizeImportSelection } from "@/lib/workflow-import"
import { describe, expect, it } from "vitest"
import { ruleFile, source, workflow } from "./workflow-import.fixtures"

describe("summarizeImportSelection", () => {
  it("needs no plain target when a plain source holds no valid workflow and still reports its failed lines", () => {
    const sources = [source("bad.json", [{ name: "Half" }, "not an object"])]

    expect(readImportInputs(sources)).toMatchObject({ needsPlainTarget: false, plainWorkflows: [] })
    expect(planWorkflowImport(sources, { plain: null, parts: {}, takenNames: new Map() })).toEqual([
      { kind: "failed", source: "bad.json", name: "Half", item: 1, problem: "missingConditions" },
      { kind: "failed", source: "bad.json", name: null, item: 2, problem: "notObject" },
    ])
  })

  it("counts valid plain workflows for one target and prepares payloads only when targeting Global", () => {
    const sources = [source("plain.json", [
      workflow("Tidy", { _slug: "tidy", enabled: true, sortOrder: 3, conditions: { schemaVersion: "1", exportToInstance: { enabled: true, targetInstanceId: 2 } } }),
      { name: "Broken" },
    ])]
    const inputs = readImportInputs(sources)

    expect(inputs.plainWorkflows).toHaveLength(1)
    expect(summarizeImportSelection(inputs, null, {})).toEqual({
      workflowCount: 0,
      singleTarget: null,
      globalWorkflows: [],
    })
    expect(summarizeImportSelection(inputs, "global", {})).toEqual({
      workflowCount: 1,
      singleTarget: "global",
      globalWorkflows: [{
        name: "Tidy",
        trackerPattern: "*",
        enabled: false,
        conditions: { schemaVersion: "1", exportToInstance: { enabled: false, targetInstanceId: 2 } },
      }],
    })
    expect(summarizeImportSelection(inputs, 7, {})).toEqual({
      workflowCount: 1,
      singleTarget: 7,
      globalWorkflows: [],
    })
  })

  it("combines non-skipped Rule file parts and drops singleTarget when workflows go to more than one target", () => {
    const sources = [source("export.json", ruleFile({ main: [workflow("A"), workflow("B")], spare: [workflow("C")] }, { global: [workflow("Everywhere")] }))]
    const inputs = readImportInputs(sources)
    const [globalPart, mainPart, sparePart] = inputs.parts

    const multi = summarizeImportSelection(inputs, null, { [globalPart.key]: "global", [mainPart.key]: 1, [sparePart.key]: "skip" })
    expect(multi.workflowCount).toBe(3)
    expect(multi.singleTarget).toBeNull()
    expect(multi.globalWorkflows.map(rule => rule.name)).toEqual(["Everywhere"])

    const single = summarizeImportSelection(inputs, null, { [globalPart.key]: "skip", [mainPart.key]: 1, [sparePart.key]: "skip" })
    expect(single).toEqual({ workflowCount: 2, singleTarget: 1, globalWorkflows: [] })
  })

  it("merges parsed file and paste inputs and combines matching targets into one singleTarget", () => {
    const fileInputs = readImportInputs([source("export.json", ruleFile({}, { global: [workflow("From file")] }))])
    const pasteInputs = readImportInputs([source("one.json", workflow("From paste"))])
    const inputs = mergeImportInputs(fileInputs, pasteInputs)
    const [globalPart] = inputs.parts

    expect(mergeImportInputs(EMPTY_IMPORT_INPUTS, pasteInputs)).toBe(pasteInputs)
    expect(mergeImportInputs(fileInputs, EMPTY_IMPORT_INPUTS)).toBe(fileInputs)

    const summary = summarizeImportSelection(inputs, "global", { [globalPart.key]: "global" })
    expect(summary.workflowCount).toBe(2)
    expect(summary.singleTarget).toBe("global")
    expect(summary.globalWorkflows.map(rule => rule.name)).toEqual(["From paste", "From file"])
  })

  it("ignores empty non-skipped parts when deciding singleTarget", () => {
    const sources = [source("export.json", ruleFile({ empty: [], main: [workflow("A")] }))]
    const inputs = readImportInputs(sources)
    const [emptyPart, mainPart] = inputs.parts

    const summary = summarizeImportSelection(inputs, null, { [emptyPart.key]: 2, [mainPart.key]: 1 })
    expect(summary).toEqual({ workflowCount: 1, singleTarget: 1, globalWorkflows: [] })
  })
})
