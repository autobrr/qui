/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { advancedChanges } from "@/lib/workflow-advanced"
import { describe, expect, it } from "vitest"

describe("advancedChanges", () => {
  it("lists nothing for a new workflow", () => {
    expect(advancedChanges({ sortingType: "default", dryRun: false, notify: true, intervalSeconds: null })).toEqual([])
  })

  it("lists each option that differs from its default, in the order the section shows them", () => {
    expect(advancedChanges({ sortingType: "score", dryRun: true, notify: false, intervalSeconds: 3600 })).toEqual(["priority", "interval", "dryRun", "notify"])
    expect(advancedChanges({ sortingType: "default", dryRun: true, notify: true, intervalSeconds: null })).toEqual(["dryRun"])
  })
})
