/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { usePendingRssRun } from "./run-now"
import { rssRunSource } from "./run-source"
import { RunHistory } from "./RunHistory"

export function RssRunHistory() {
  const { t } = useTranslation("crossseed")
  return (
    <RunHistory
      source={rssRunSource}
      title={t("runHistory.title")}
      dialogTitle={time => t("runHistory.dialog.title", { time })}
      pendingRun={usePendingRssRun()}
    />
  )
}
