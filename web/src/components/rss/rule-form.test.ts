/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { RSSAutoDownloadRule } from "@/types"
import { DEFAULT_RULE_FORM_STATE, formStateOf, hasAdvancedValue, ruleOf, termCount } from "./rule-form"

const rule: RSSAutoDownloadRule = {
  enabled: false,
  priority: 2,
  useRegex: true,
  mustContain: "show|series",
  mustNotContain: "cam",
  affectedFeeds: ["https://feeds.example.invalid/a"],
  ignoreDays: 0,
  smartFilter: false,
  torrentParams: { category: "tv", operating_mode: "AutoManaged" },
}

describe("rule form", () => {
  it("keeps the fields that the form does not show when it saves a rule", () => {
    const saved = ruleOf({ ...formStateOf(rule), savePath: "/data/tv" }, rule)
    expect(saved.enabled).toBe(false)
    expect(saved.priority).toBe(2)
    expect(saved.torrentParams).toMatchObject({ category: "tv", operating_mode: "AutoManaged", save_path: "/data/tv" })
  })

  it("builds an enabled rule from a new form", () => {
    expect(ruleOf(DEFAULT_RULE_FORM_STATE)).toMatchObject({ enabled: true, mustContain: "", affectedFeeds: [] })
  })

  it("opens Advanced only for a rule that sets an advanced field", () => {
    expect(hasAdvancedValue(formStateOf(rule))).toBe(false)
    expect(hasAdvancedValue({ ...DEFAULT_RULE_FORM_STATE, ignoreDays: 3 })).toBe(true)
    expect(hasAdvancedValue({ ...DEFAULT_RULE_FORM_STATE, addStopped: false })).toBe(true)
    expect(hasAdvancedValue({ ...DEFAULT_RULE_FORM_STATE, episodeFilter: "S01" })).toBe(true)
  })

  it("counts the terms of a filter", () => {
    expect(termCount("a|b||c")).toBe(3)
    expect(termCount("")).toBe(0)
  })
})
