/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

const reasonKeys = new Map([
  ["filename search returned no results", "crossseed:searchDetail.emptySearch"],
  ["audio track count mismatch", "crossseed:searchDetail.trackCount"],
  ["audio track 1:1 correspondence failed", "crossseed:searchDetail.trackPair"],
  ["source site", "crossseed:searchDetail.sourceSite"],
  ["you already seed it there", "crossseed:searchDetail.seeded"],
  ["not selected", "crossseed:searchDetail.notSelected"],
  ["no usable filename to search", "crossseed:searchDetail.noName"],
  ["too many release groups to compare tracks", "crossseed:searchDetail.tooBroad"],
  ["no matching total size", "crossseed:searchDetail.totalSize"],
  ["unknown local size", "crossseed:searchDetail.unknownSize"],
  ["local files cannot be compared as audio", "crossseed:searchDetail.notAudio"],
  ["no result within the audio size and format limits", "crossseed:searchDetail.audioLimits"],
  ["invalid file list", "crossseed:searchDetail.fileList"],
  ["empty full file table", "crossseed:searchDetail.fileList"],
  ["invalid or duplicate full file table entry", "crossseed:searchDetail.fileList"],
  ["nonpositive full torrent size", "crossseed:searchDetail.unknownSize"],
  ["missing or inconsistent torrent details", "crossseed:searchDetail.metadata"],
  ["selected target host changed", "crossseed:searchDetail.metadata"],
  ["no admissible file evidence: incomplete or inconsistent catalog-file evidence", "crossseed:searchDetail.metadata"],
  ["audio size outside allowed range", "crossseed:searchDetail.audioSize"],
  ["audio format mismatch", "crossseed:searchDetail.format"],
  ["disallowed video or archive file", "crossseed:searchDetail.sidecar"],
  ["no eligible indexers", "crossseed:searchDetail.noIndexers"],
  ["no eligible indexers after filtering", "crossseed:searchDetail.filtered"],
  ["all eligible indexers within cooldown", "crossseed:searchDetail.indexerCooldown"],
  ["no indexers support required caps", "crossseed:searchDetail.capabilities"],
  ["no RED/OPS API key for the target site", "crossseed:searchDetail.missingKey"],
  ["season pack searches require a Torznab indexer", "crossseed:searchDetail.packSource"],
  ["no pack for this series and season", "crossseed:searchDetail.noPack"],
  ["duplicate listing", "crossseed:searchDetail.duplicate"],
  ["season pack already in qBittorrent", "crossseed:searchDetail.packExists"],
  ["season pack on the blocklist", "crossseed:searchDetail.packBlocked"],
  ["season pack skipped after a failed add", "crossseed:searchDetail.packFailed"],
  ["season pack in cooldown", "crossseed:searchDetail.packCooldown"],
  ["no results", "crossseed:searchDetail.noResults"],
  ["incomplete search", "crossseed:searchDetail.incomplete"],
  ["release mismatch", "crossseed:searchDetail.release"],
  ["year mismatch", "crossseed:searchDetail.year"],
  ["size mismatch", "crossseed:searchDetail.size"],
  ["searched recently", "crossseed:scan.gazelleSummary.reasons.cooldown"],
  ["not music", "crossseed:scan.gazelleSummary.reasons.notMusic"],
  ["selected indexers were filtered out", "crossseed:searchDetail.filtered"],
  ["selected indexers do not support required caps", "crossseed:searchDetail.capabilities"],
  ["empty file list", "crossseed:searchDetail.fileList"],
  ["nonpositive audio file size", "crossseed:searchDetail.audioSize"],
])

const mismatchFields = new Map([
  ["title mismatch", "crossseed:searchDetail.fields.title"],
  ["artist mismatch", "crossseed:searchDetail.fields.artist"],
  ["date mismatch", "crossseed:searchDetail.fields.date"],
  ["content type mismatch", "crossseed:searchDetail.fields.contentType"],
  ["season mismatch", "crossseed:searchDetail.fields.season"],
  ["episode mismatch", "crossseed:searchDetail.fields.episode"],
  ["group mismatch", "crossseed:searchDetail.fields.group"],
  ["group/site mismatch", "crossseed:searchDetail.fields.groupSite"],
  ["site mismatch", "crossseed:searchDetail.fields.site"],
  ["checksum mismatch", "crossseed:searchDetail.fields.checksum"],
  ["source mismatch", "crossseed:searchDetail.fields.source"],
  ["resolution mismatch", "crossseed:searchDetail.fields.resolution"],
  ["collection mismatch", "crossseed:searchDetail.fields.collection"],
  ["bit depth mismatch", "crossseed:searchDetail.fields.bitDepth"],
  ["cut mismatch", "crossseed:searchDetail.fields.cut"],
  ["edition mismatch", "crossseed:searchDetail.fields.edition"],
  ["language mismatch", "crossseed:searchDetail.fields.language"],
  ["version mismatch", "crossseed:searchDetail.fields.version"],
  ["disc mismatch", "crossseed:searchDetail.fields.disc"],
  ["platform mismatch", "crossseed:searchDetail.fields.platform"],
  ["architecture mismatch", "crossseed:searchDetail.fields.architecture"],
  ["codec mismatch", "crossseed:searchDetail.fields.codec"],
  ["hdr mismatch", "crossseed:searchDetail.fields.hdr"],
  ["music format mismatch", "crossseed:searchDetail.fields.musicFormat"],
])

function translateReason(t: TFunction, reason: string): string {
  const key = reasonKeys.get(reason)
  if (key) return t(key)
  const field = mismatchFields.get(reason)
  if (field) return t("crossseed:searchDetail.mismatch", { field: t(field) })
  return ""
}

function translatePart(t: TFunction, part: string): string {
  const counted = /^(.+) ×(\d+)$/.exec(part)
  if (counted) {
    const reason = translateReason(t, counted[1]) || t("crossseed:searchDetail.release")
    return t("crossseed:searchDetail.rejected", { reason, total: counted[2] })
  }
  const excluded = /^(\d+) excluded by content filters$/.exec(part)
  if (excluded) return t("crossseed:searchDetail.excluded", { total: excluded[1] })
  const existing = /^(\d+) already in qBittorrent$/.exec(part)
  if (existing) return t("crossseed:searchDetail.existing", { total: existing[1] })
  return translateReason(t, part)
}

export function crossSeedSearchDetail(t: TFunction, detail: string, masked: boolean): string {
  if (masked) return detail
  return detail.split(" · ").map(group => {
    const seeded = /^skipped: already seeded from (\d+) tracker\(s\)$/.exec(group)
    if (seeded) return t("crossseed:searchDetail.seededOn", { count: Number(seeded[1]) })
    if (group.startsWith("load torznab indexers: ")) return t("crossseed:searchDetail.indexersFailed")
    const site = /^([^()]+) \((.+)\)$/.exec(group)
    const reason = (site?.[2] ?? group).split(", ").map(part =>
      translatePart(t, part) || (site ? t("common:status.unknown") : "")
    ).filter(Boolean).join(", ")
    return site ? t("crossseed:searchDetail.siteReason", { site: site[1], reason }) : reason
  }).filter(Boolean).join(" · ")
}
