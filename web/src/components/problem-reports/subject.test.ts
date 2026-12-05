/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import i18next from "i18next"
import { describe, expect, it } from "vitest"

import "@/i18n"
import { searchFactRows } from "@/components/problem-reports/subject"
import type { ProblemReportFacts } from "@/types"

function factsWithTolerance(sizeTolerancePercent: number): ProblemReportFacts {
  return {
    brrbinUrl: "https://brrbin.example.invalid",
    qui: { version: "1.2.3", startedAt: "2026-11-19T08:00:00Z", os: "linux", arch: "amd64", appContainer: false, database: "sqlite", logLevel: "INFO", experimentalFeatures: [] },
    instances: [],
    notices: [],
    logs: { warnings: [], all: [] },
    matchPolicy: {
      titleRescue: false,
      individualEpisodes: false,
      sizeTolerancePercent,
      allowMissingCandidateGroup: false,
      skipSizeCheck: false,
      seasonPack: { skipRepackCompare: false, simplifyHdrCompare: false, simplifyWebCompare: false, skipYearCompare: false },
    },
  }
}

describe("searchFactRows", () => {
  it.each([
    [5, "5"],
    [0.05, "0.05"],
    [2.25, "2.25"],
  ])("shows a saved size tolerance of %s with every decimal", async (tolerance, shown) => {
    await i18next.changeLanguage("en")
    const t = i18next.getFixedT("en", "common")
    const [policy] = searchFactRows(factsWithTolerance(tolerance), t)
    expect(policy.value).toBe(t("problemReports.facts.sizeTolerance", { percent: shown }))
  })
})
