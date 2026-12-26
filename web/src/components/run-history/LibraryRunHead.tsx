/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIncognito } from "@/lib/incognito"
import type { CrossSeedGazelleSiteSummary, CrossSeedSearchFilters } from "@/types"
import { useTranslation } from "react-i18next"

import type { LibraryRunDetails } from "./run-facts"
import { RunSources, SourceOutage } from "./RunSources"

const gazelleReasonKeys: Record<string, string> = {
  cooldown: "scan.gazelleSummary.reasons.cooldown",
  source_site: "scan.gazelleSummary.reasons.sourceSite",
  already_seeded: "scan.gazelleSummary.reasons.alreadySeeded",
  not_music: "scan.gazelleSummary.reasons.notMusic",
}

export function LibraryRunHead({ details }: { details: LibraryRunDetails }) {
  const { t } = useTranslation("crossseed")
  return (
    <>
      {details.source && <SourceOutage source={details.source} />}
      {details.sources.length > 0 && <RunSources sources={details.sources} />}
      {details.waitingTorrents > 0 && (
        <span className="block">{t("scan.stoppedAtLimit", { limit: details.searchLimit, count: details.waitingTorrents })}</span>
      )}
      <RunFiltersLine filters={details.filters} />
      {details.gazelleSummary.length > 0 && <GazelleRunSummary summary={details.gazelleSummary} />}
    </>
  )
}

function GazelleRunSummary({ summary }: { summary: CrossSeedGazelleSiteSummary[] }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const sites = summary.map(site => {
    const notAsked = Object.entries(site.notAsked ?? {})
    const notAskedTotal = notAsked.reduce((total, [, count]) => total + count, 0)
    const reasons = notAsked
      .map(([reason, count]) => t("scan.gazelleSummary.reasonCount", { count, reason: t(Object.hasOwn(gazelleReasonKeys, reason) ? gazelleReasonKeys[reason] : "scan.gazelleSummary.reasons.other") }))
      .join(", ")
    const counts = t("scan.gazelleSummary.site", { name: incognito.tracker(site.name), asked: site.asked, matched: site.matched, failed: site.failed })
    return notAskedTotal > 0 ? t("scan.gazelleSummary.siteWithNotAsked", { counts, notAsked: notAskedTotal, reasons }) : counts
  })
  return <span className="block [overflow-wrap:anywhere]">{t("scan.gazelleSummary.line", { sites: sites.join("; ") })}</span>
}

function RunFiltersLine({ filters }: { filters: CrossSeedSearchFilters }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const describe = (categories?: string[] | null, tags?: string[] | null) => [
    ...(categories?.length ? [t("scan.runFilters.categories", { list: categories.map(incognito.category).join(", ") })] : []),
    ...(tags?.length ? [t("scan.runFilters.tags", { list: tags.map(incognito.tag).join(", ") })] : []),
  ].join("; ")
  const include = describe(filters.categories, filters.tags)
  const exclude = describe(filters.excludeCategories, filters.excludeTags)
  if (!include && !exclude) return null
  return (
    <span className="flex flex-wrap gap-x-4 [overflow-wrap:anywhere]">
      {include && <span>{t("scan.runFilters.include", { filters: include })}</span>}
      {exclude && <span>{t("scan.runFilters.exclude", { filters: exclude })}</span>}
    </span>
  )
}
