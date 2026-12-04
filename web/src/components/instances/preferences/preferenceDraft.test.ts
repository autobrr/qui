/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { PreferenceField } from "@/types"

import { changedTabs, changedValues, draftOf, preferenceDraftReducer } from "./preferenceDraft"

const fields: PreferenceField[] = [
  { key: "dht", value: true, tab: "bittorrent", section: "privacy", control: "switch" },
  { key: "max_inactive_seeding_time_enabled", value: false, tab: "bittorrent", section: "seedingLimits", control: "switch" },
  { key: "max_inactive_seeding_time", value: -1, tab: "bittorrent", section: "seedingLimits", control: "number", dependsOn: "max_inactive_seeding_time_enabled" },
  { key: "up_limit", value: 0, tab: "speed", section: "globalRateLimits", control: "number" },
]

const start = Object.fromEntries(fields.map(field => [field.key, field.value]))

describe("preferenceDraftReducer", () => {
  it("starts from the values it gets with the first edit", () => {
    const draft = preferenceDraftReducer(null, { type: "set", key: "up_limit", value: 3072, fields, start })
    expect(draft.saved).toEqual(start)
    expect(changedValues(draft)).toEqual({ up_limit: 3072 })
  })

  it("fills a dependent limit with its starting value when its switch turns on, and drops it again when it turns off", () => {
    const on = preferenceDraftReducer(null, { type: "set", key: "max_inactive_seeding_time_enabled", value: true, fields, start })
    expect(on.values.max_inactive_seeding_time).toBe(1440)
    const off = preferenceDraftReducer(on, { type: "set", key: "max_inactive_seeding_time_enabled", value: false, fields, start })
    expect(changedValues(off)).toEqual({})
  })

  it("moves the saved values forward, so the same edit counts as no change", () => {
    const edited = preferenceDraftReducer(null, { type: "set", key: "dht", value: false, fields, start })
    const saved = preferenceDraftReducer(edited, { type: "saved", changed: changedValues(edited), start })
    expect(changedValues(saved)).toEqual({})
  })
})

describe("changedTabs", () => {
  it("names each tab that holds a change", () => {
    const draft = draftOf(null, start)
    expect([...changedTabs(fields, changedValues({ ...draft, values: { ...draft.values, dht: false, up_limit: 1024 } }))]).toEqual(["bittorrent", "speed"])
  })
})
