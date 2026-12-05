/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { CrossSeedGazelleLookup, CrossSeedGazelleLookupReason } from "@/types"

// i18n-namespace: torrents

const statusKeys: Partial<Record<CrossSeedGazelleLookup["status"], string>> = {
  will_ask: "crossSeedDialog.gazelle.willAsk",
  match: "crossSeedDialog.gazelle.match",
  no_match: "crossSeedDialog.gazelle.noMatch",
}

const notAskedKeys: Partial<Record<CrossSeedGazelleLookupReason, string>> = {
  cooldown: "crossSeedDialog.gazelle.notAsked.cooldown",
  not_selected: "crossSeedDialog.gazelle.notAsked.notSelected",
  source_site: "crossSeedDialog.gazelle.notAsked.sourceSite",
  already_seeded: "crossSeedDialog.gazelle.notAsked.alreadySeeded",
  not_music: "crossSeedDialog.gazelle.notAsked.notMusic",
}

const failedKeys: Partial<Record<CrossSeedGazelleLookupReason, string>> = {
  key_rejected: "crossSeedDialog.gazelle.failed.keyRejected",
  timed_out: "crossSeedDialog.gazelle.failed.timedOut",
  no_answer: "crossSeedDialog.gazelle.failed.noAnswer",
  server_error: "crossSeedDialog.gazelle.failed.serverError",
  rate_limited: "crossSeedDialog.gazelle.failed.rateLimited",
}

export function gazelleLookupTextKey(lookup: Pick<CrossSeedGazelleLookup, "status" | "reason">): string {
  if (lookup.status === "not_asked") {
    return (lookup.reason && notAskedKeys[lookup.reason]) ?? "crossSeedDialog.gazelle.notAsked.other"
  }
  if (lookup.status === "failed") {
    return (lookup.reason && failedKeys[lookup.reason]) ?? "crossSeedDialog.gazelle.failed.other"
  }
  if (lookup.status === "will_ask" && lookup.reason === "key_rejected") {
    return "crossSeedDialog.gazelle.willAskRejected"
  }
  return statusKeys[lookup.status] ?? "crossSeedDialog.gazelle.willAsk"
}

export function gazelleReportLines(lookups: CrossSeedGazelleLookup[]): string[] {
  if (lookups.length === 0) {
    return []
  }
  return [
    "RED/OPS:",
    ...lookups.map(lookup => {
      const reason = lookup.reason ? ` (${lookup.reason})` : ""
      const detail = lookup.detail ? ` - ${lookup.detail}` : ""
      return `  ${lookup.name}: ${lookup.status}${reason}${detail}`
    }),
  ]
}

export function gazelleStatusClass(status: CrossSeedGazelleLookup["status"]): string {
  if (status === "failed") return "text-destructive"
  if (status === "match") return "text-primary"
  return "text-muted-foreground"
}
