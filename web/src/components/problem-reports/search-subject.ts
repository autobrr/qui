/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CrossSeedGazelleLookup, CrossSeedSearchDecisionTrace, ProblemReportSearchInputs, ProblemReportSearchSubject } from "@/types"

export interface SearchSubjectInputs extends ProblemReportSearchInputs {
  trace: CrossSeedSearchDecisionTrace | undefined
  torrentName: string
  indexerNameMap: Record<number, string>
  gazelleLookups: CrossSeedGazelleLookup[]
  breakdown: string
}

export function searchSubject({ trace, torrentName, indexerNameMap, gazelleLookups, breakdown, ...inputs }: SearchSubjectInputs): ProblemReportSearchSubject {
  return {
    ...inputs,
    breakdown,
    report: {
      trace,
      torrentName,
      indexerNames: (trace?.indexers ?? []).map(outcome => indexerNameMap[outcome.indexerId] ?? `indexer ${outcome.indexerId}`),
      gazelleLookups,
    },
  }
}
