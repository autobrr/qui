/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { Narrowing } from "@/hooks/useTorrentListNarrowing"
import { useTranslation } from "react-i18next"

export function useTorrentListEmptyMessage(active: readonly Narrowing[]): string {
  const { t } = useTranslation("torrents")
  if (active.includes("sidebar") || active.includes("columns")) return t("emptyState.noFilterMatches")
  if (active.includes("search")) return t("emptyState.noSearchMatches")
  return t("emptyState.noTorrents")
}
