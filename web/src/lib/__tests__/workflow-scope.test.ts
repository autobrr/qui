/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { GlobalAutomation } from "@/types"

import { firstInstanceWhereItRuns, globalEditorInstanceIds } from "../workflow-scope"

const instances = [{ id: 1 }, { id: 2 }, { id: 3 }]

function rule(id: number, skipped: number[]): GlobalAutomation {
  return {
    id, name: `Rule ${id}`, trackerPattern: "*", enabled: true, dryRun: false, notify: false, sortOrder: id, conditions: { schemaVersion: "1" },
    willNotRunOn: skipped.map(instanceId => ({ instanceId, instanceName: "", field: "IS_UNREGISTERED", requires: "qBittorrent 5.1+" })),
  }
}

describe("firstInstanceWhereItRuns", () => {
  it("skips the instances where the rule won't run, and falls back to the first one", () => {
    expect(firstInstanceWhereItRuns(rule(1, [1]), instances)).toBe(2)
    expect(firstInstanceWhereItRuns(rule(1, [1, 2, 3]), instances)).toBe(1)
    expect(firstInstanceWhereItRuns(rule(1, []), [])).toBeUndefined()
  })
})

describe("globalEditorInstanceIds", () => {
  it("lists once each instance that Add or an Edit of a Global rule opens the editor on", () => {
    expect(globalEditorInstanceIds([rule(1, []), rule(2, [1]), rule(3, [1, 2])], instances)).toEqual([1, 2, 3])
    expect(globalEditorInstanceIds([], instances)).toEqual([1])
    expect(globalEditorInstanceIds([rule(1, [])], [])).toEqual([])
  })
})
