/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useIncognito } from "@/lib/incognito"
import { gazelleLookupTextKey } from "@/lib/gazelle-lookup"
import type { CrossSeedGazelleLookup } from "@/types"

export function useGazelleLookupText() {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { formatTimeOnly } = useDateTimeFormatters()
  return (lookup: CrossSeedGazelleLookup) => t(gazelleLookupTextKey(lookup), {
    site: incognito.on ? incognito.tracker(lookup.name) : lookup.shortName,
    detail: incognito.reason(lookup.detail ?? ""),
    time: lookup.retryAt ? formatTimeOnly(Date.parse(lookup.retryAt) / 1000, true) : "",
  })
}
