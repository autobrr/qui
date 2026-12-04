/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { customGroupError } from "../workflow-custom-group"

describe("customGroupError", () => {
  it.each([
    { name: "a blank id", id: "  ", keys: 1, existing: [], want: { field: "id", messageKey: "preferences.workflowDialog.toast.groupIdEmpty" } },
    { name: "an id with a space", id: "my group", keys: 1, existing: [], want: { field: "id", messageKey: "preferences.workflowDialog.toast.groupIdInvalid" } },
    { name: "no key", id: "release", keys: 0, existing: [], want: { field: "keys", messageKey: "preferences.workflowDialog.toast.selectGroupKey" } },
    { name: "an id that exists", id: "release", keys: 1, existing: ["release"], want: { field: "id", messageKey: "preferences.workflowDialog.toast.groupExists" } },
    { name: "a new id with a key", id: "release_2", keys: 2, existing: ["release"], want: null },
  ])("names the field for $name", ({ id, keys, existing, want }) => {
    expect(customGroupError(id, keys, existing)).toEqual(want)
  })
})
