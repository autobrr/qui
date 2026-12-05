/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CrossSeedResultClass, CrossSeedRunListItem, CrossSeedRunResult } from "@/types"

const classKeys: Record<CrossSeedResultClass, string> = {
  failed: "crossseed:runResult.classes.failed",
  stranded: "crossseed:runResult.classes.stranded",
  added: "crossseed:runResult.classes.added",
  exists: "crossseed:runResult.classes.exists",
  skipped: "crossseed:runResult.classes.skipped",
}

const classRank: Record<CrossSeedResultClass, number> = {
  failed: 0,
  stranded: 1,
  added: 2,
  exists: 3,
  skipped: 4,
}

const reasonKeys = {
  added: "crossseed:runResult.reasons.added",
  added_hardlink: "crossseed:runResult.reasons.addedHardlink",
  added_reflink: "crossseed:runResult.reasons.addedReflink",
  exists: "crossseed:runResult.reasons.exists",
  no_match: "crossseed:runResult.reasons.noMatch",
  rejected: "crossseed:runResult.reasons.rejected",
  blocked: "crossseed:runResult.reasons.blocked",
  requires_hardlink_reflink: "crossseed:runResult.reasons.requiresLinkMode",
  below_threshold: "crossseed:runResult.reasons.belowThreshold",
  skipped_recheck: "crossseed:runResult.reasons.skippedRecheck",
  skipped_recheck_fix_tag: "crossseed:runResult.reasons.skippedRecheckFixTag",
  skipped_unsafe_pieces: "crossseed:runResult.reasons.unsafePieces",
  content_mismatch: "crossseed:runResult.reasons.contentMismatch",
  season_pack_cooldown: "crossseed:runResult.reasons.seasonPackCooldown",
  would_add: "crossseed:runResult.reasons.wouldAdd",
  no_instance: "crossseed:runResult.reasons.noInstance",
  alignment_failed: "crossseed:runResult.reasons.alignmentFailed",
  pause_failed: "crossseed:runResult.reasons.pauseFailed",
  partial_pool_registration_error: "crossseed:runResult.reasons.partialPoolFailed",
  error: "crossseed:runResult.reasons.error",
  no_save_path: "crossseed:runResult.reasons.noSavePath",
  invalid_content_path: "crossseed:runResult.reasons.invalidContentPath",
  hardlink_error: "crossseed:runResult.reasons.hardlinkError",
  reflink_error: "crossseed:runResult.reasons.reflinkError",
  size_mismatch: "crossseed:runResult.reasons.sizeMismatch",
  crossseed_instance_unavailable: "crossseed:runResult.reasons.crossSeedUnavailable",
  crossseed_instance_cannot_see_data: "crossseed:runResult.reasons.crossSeedCannotSee",
  lookup_failed: "crossseed:runResult.reasons.lookupFailed",
  download_failed: "crossseed:runResult.reasons.downloadFailed",
  request_failed: "crossseed:runResult.reasons.requestFailed",
  canceled: "crossseed:runResult.reasons.canceled",
}

function isKnownReason(reason: string): reason is keyof typeof reasonKeys {
  return Object.hasOwn(reasonKeys, reason)
}

export function runResultClassKey(resultClass: CrossSeedResultClass): string {
  return classKeys[resultClass]
}

export function runResultReasonKey(result: Pick<CrossSeedRunResult, "class" | "reason">): string {
  return isKnownReason(result.reason) ? reasonKeys[result.reason] : classKeys[result.class]
}

export function runResultShowsInstance(resultClass: CrossSeedResultClass): boolean {
  switch (resultClass) {
    case "added":
    case "stranded":
    case "failed":
      return true
    case "exists":
    case "skipped":
      return false
  }
}

export function runResultShowsDetail(resultClass: CrossSeedResultClass): boolean {
  switch (resultClass) {
    case "failed":
    case "stranded":
    case "skipped":
      return true
    case "added":
    case "exists":
      return false
  }
}

export function runHasResults(run: CrossSeedRunListItem): boolean {
  if (!run.resultsKept) {
    return run.crossSeedsAdded + run.candidatesFailed + run.candidatesSkipped > 0
  }
  return Object.values(run.counts).some(count => count > 0)
}

export interface RunResultGroup {
  resultClass: CrossSeedResultClass
  results: CrossSeedRunResult[]
}

export function groupRunResults(results: readonly CrossSeedRunResult[]): RunResultGroup[] {
  const groups = new Map<CrossSeedResultClass, CrossSeedRunResult[]>()
  for (const result of results) {
    const group = groups.get(result.class)
    if (group) {
      group.push(result)
    } else {
      groups.set(result.class, [result])
    }
  }
  return [...groups.entries()]
    .sort(([a], [b]) => classRank[a] - classRank[b])
    .map(([resultClass, grouped]) => ({ resultClass, results: grouped }))
}
