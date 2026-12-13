/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { EMPTY_IMPORT_INPUTS, mergeImportInputs, planWorkflowImport, readImportInputs, summarizeImportSelection } from "@/lib/workflow-import"
import { matchId } from "@/lib/workflow-instance-import"
import { buildRuleFile } from "@/lib/workflow-rule-file"
import { toDuplicateInput, toExportFormat, toExportJSON } from "@/lib/workflow-utils"
import type { AutomationRule, RuleCondition } from "@/types"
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

describe("Global workflow references", () => {
  const cinema = { key: "1", name: "Cinema" }
  const archive = { key: "2", name: "Archive" }
  const localCinema = { key: "2", name: "Cinema" }
  const library = { key: "1", name: "Library" }
  const condition: RuleCondition = {
    operator: "AND",
    conditions: [
      { field: "INSTANCE", operator: "EQUAL", instances: [cinema] },
      { operator: "OR", negate: true, conditions: [{ field: "INSTANCE", operator: "NOT_EQUAL", instances: [archive] }] },
    ],
  }
  const rule: AutomationRule = {
    id: 23, name: "Queue", trackerPattern: "*", enabled: true, notify: true, dryRun: false, sortOrder: 1, intervalSeconds: 7200,
    instanceSelection: { mode: "except", instances: [archive] },
    conditions: { schemaVersion: "1", pause: { enabled: true, condition } },
    sortingConfig: {
      schemaVersion: "1", type: "score", direction: "DESC",
      scoreRules: [{ type: "conditional", conditional: { condition: { field: "INSTANCE", operator: "EQUAL", instances: [cinema] }, score: 5 } }],
    },
  }

  it("uses the same names in a Rule file and copied JSON, then replaces every occurrence with the confirmed destination", () => {
    const file = buildRuleFile([rule], [])
    const copied = JSON.parse(toExportJSON(toExportFormat(rule)))
    expect(file.global).toEqual([copied])
    expect(copied.instanceSelection).toEqual(rule.instanceSelection)
    expect(toDuplicateInput(rule, [])).toMatchObject({ ...copied, name: "Queue (copy)", enabled: false })
    const sources = [source("queue.json", file), source("paste", [copied])]
    const [part] = readImportInputs(sources).parts
    const steps = planWorkflowImport(sources, {
      plain: "global", parts: { [part.key]: "global" }, takenNames: new Map(),
      matches: new Map([[matchId(cinema), localCinema], [matchId(archive), library]]),
    })
    expect(steps).toHaveLength(2)
    for (const step of steps) {
      expect(step).toMatchObject({ kind: "create", payload: {
        enabled: false, intervalSeconds: 7200, instanceSelection: { mode: "except", instances: [library] },
        conditions: { pause: { enabled: true, condition: { operator: "AND", conditions: [
          { operator: "EQUAL", instances: [localCinema] },
          { negate: true, conditions: [{ operator: "NOT_EQUAL", instances: [library] }] },
        ] } } },
        sortingConfig: { scoreRules: [{ conditional: { score: 5, condition: { instances: [localCinema] } } }] },
      } })
    }
  })

  it("merges distinct sources within each list when both map to one destination but rejects repeated source keys", () => {
    const instances = [cinema, archive]
    const inputs = [
      { ...rule, instanceSelection: { mode: "except", instances },
        conditions: { schemaVersion: "1", pause: { enabled: true, condition: { field: "INSTANCE", operator: "NOT_EQUAL", instances } } } },
      { ...rule, instanceSelection: { mode: "only", instances: [cinema, cinema] } },
    ]
    const steps = planWorkflowImport([source("paste", inputs)], {
      plain: "global", parts: {}, takenNames: new Map(),
      matches: new Map([[matchId(cinema), library], [matchId(archive), library]]),
    })
    expect(steps).toMatchObject([
      { kind: "create", payload: {
        instanceSelection: { mode: "except", instances: [library] },
        conditions: { pause: { condition: { operator: "NOT_EQUAL", instances: [library] } } },
        sortingConfig: { scoreRules: [{ conditional: { condition: { instances: [library] } } }] },
      } },
      { kind: "failed", problem: "invalidReference" },
    ])
  })

  it("keeps a valid sibling when a deeply nested workflow cannot be copied for mapping", () => {
    const leaf = JSON.stringify({ field: "INSTANCE", operator: "EQUAL", instances: [cinema] })
    const nested = "{\"operator\":\"AND\",\"conditions\":[".repeat(10000) + leaf + "]}".repeat(10000)
    const text = `[{"name":"Deep","conditions":{"schemaVersion":"1","pause":{"enabled":true,"condition":${nested}}}},${JSON.stringify(workflow("Sibling"))}]`
    const steps = planWorkflowImport([{ id: "list", label: "list", text }], {
      plain: "global", parts: {}, takenNames: new Map(), matches: new Map([[matchId(cinema), library]]),
    })
    expect(steps).toMatchObject([
      { kind: "failed", name: "Deep", problem: "mappingFailed" },
      { kind: "create", payload: { name: "Sibling", enabled: false } },
    ])
  })

  it("blocks unresolved exclusions and score references independently and keeps empty Only distinct from legacy All", () => {
    const sources = [source("paste", [
      workflow("Except", { instanceSelection: rule.instanceSelection }),
      workflow("Score", { sortingConfig: rule.sortingConfig }),
      workflow("Unknown", { instanceSelection: { mode: "only", instances: [{ ...cinema, typo: 42 }] } }),
      workflow("None", { instanceSelection: { mode: "only", instances: [] } }),
      workflow("Legacy"),
    ])]
    const steps = planWorkflowImport(sources, { plain: "global", parts: {}, takenNames: new Map(), matches: new Map() })
    expect(steps).toMatchObject([
      { kind: "failed", problem: "unmapped" },
      { kind: "failed", problem: "unmapped" },
      { kind: "failed", problem: "invalidReference" },
      { kind: "create", payload: { enabled: false, instanceSelection: { mode: "only", instances: [] } } },
      { kind: "create", payload: { enabled: false, name: "Legacy" } },
    ])
    expect(steps[4]).not.toHaveProperty("payload.instanceSelection")
  })
})
