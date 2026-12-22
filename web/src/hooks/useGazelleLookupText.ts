/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import type { DateTimePreferences } from "@/hooks/usePersistedDateTimePreferences"
import { crossSeedSearchDetail } from "@/lib/cross-seed-detail"
import { formatTimestamp, isSameDay } from "@/lib/dateTimeUtils"
import { useIncognito } from "@/lib/incognito"
import { gazelleLookupTextKey } from "@/lib/gazelle-lookup"
import type { CrossSeedGazelleLookup } from "@/types"

export function useGazelleLookupText() {
  const { t } = useTranslation(["torrents", "crossseed"])
  const incognito = useIncognito()
  const { formatTimeOnly, preferences } = useDateTimeFormatters()
  return (lookup: CrossSeedGazelleLookup) => {
    const options = {
      site: incognito.on ? incognito.tracker(lookup.name) : lookup.shortName,
      detail: incognito.reason(lookup.detail ?? ""),
      code: lookup.httpStatus,
    }
    if (lookup.status === "no_match" && options.detail) {
      return crossSeedSearchDetail(t, options.detail, incognito.on) || t(gazelleLookupTextKey(lookup))
    }
    if (!lookup.retryAt) {
      return t(gazelleLookupTextKey(lookup), options)
    }
    const retryAt = new Date(lookup.retryAt)
    const seconds = retryAt.getTime() / 1000
    if (isSameDay(retryAt, new Date(), preferences.timezone)) {
      return t(gazelleLookupTextKey(lookup), { ...options, time: formatTimeOnly(seconds, true) })
    }
    const withDay: DateTimePreferences = { ...preferences, dateFormat: preferences.dateFormat === "relative" ? "iso" : preferences.dateFormat }
    return t("crossSeedDialog.gazelle.failed.rateLimitedLaterDay", { ...options, time: formatTimestamp(seconds, withDay, true) })
  }
}
