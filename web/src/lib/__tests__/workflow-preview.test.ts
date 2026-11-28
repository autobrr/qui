/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { previewActionOf } from "@/lib/workflow-preview"
import { describe, expect, it } from "vitest"

describe("previewActionOf", () => {
  const tag = (tags: string[], enabled = true) => ({ enabled, tags, mode: "full" as const })
  const deleteAction = { enabled: true, mode: "delete" as const }
  const category = { enabled: true, category: "sorted" }

  it.each([
    { name: "delete alone", expected: "delete", conditions: { schemaVersion: "1", delete: deleteAction } },
    { name: "category alone", expected: "category", conditions: { schemaVersion: "1", category } },
    { name: "tags alone", expected: "tag", conditions: { schemaVersion: "1", tags: [tag(["sorted"])] } },
    { name: "a single tag action", expected: "tag", conditions: { schemaVersion: "1", tag: tag(["sorted"]) } },
    { name: "delete and category", expected: "deleteAndCategory", conditions: { schemaVersion: "1", delete: deleteAction, category } },
    { name: "delete and tags", expected: "delete", conditions: { schemaVersion: "1", delete: deleteAction, tags: [tag(["sorted"])] } },
    { name: "category and tags", expected: "category", conditions: { schemaVersion: "1", category, tags: [tag(["sorted"])] } },
    { name: "a blank tag action left out of the payload", expected: null, conditions: { schemaVersion: "1", pause: { enabled: true } } },
    { name: "only a switched-off tag action", expected: null, conditions: { schemaVersion: "1", tags: [tag(["later"], false)] } },
    { name: "switched-off delete and category", expected: null, conditions: { schemaVersion: "1", delete: { ...deleteAction, enabled: false }, category: { ...category, enabled: false } } },
  ])("returns $expected for $name", ({ conditions, expected }) => {
    expect(previewActionOf({ conditions })).toBe(expected)
  })
})
