/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { previewActionOf } from "@/lib/workflow-preview"
import type { ActionConditions } from "@/types"
import { describe, expect, it } from "vitest"

import cases from "../../../../internal/api/handlers/testdata/preview_actions.json"

describe("previewActionOf", () => {
  it.each(cases)("returns $expected for $name", ({ conditions, expected }) => {
    expect(previewActionOf({ conditions: conditions as ActionConditions }) ?? "none").toBe(expected)
  })
})
