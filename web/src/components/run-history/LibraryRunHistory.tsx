/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"

import { usePendingLibraryRun } from "./run-now"
import { libraryRunSource } from "./run-source"
import { RunHistory } from "./RunHistory"

export function LibraryRunHistory({ instanceId }: { instanceId: number }) {
  const { t } = useTranslation("crossseed")
  const ownResults = useExperimentalFeature("multiInstanceLibraryScan")
  const source = useMemo(() => libraryRunSource(instanceId, ownResults), [instanceId, ownResults])
  return (
    <RunHistory
      key={instanceId}
      source={source}
      title={t("runHistory.libraryTitle")}
      dialogTitle={time => t("runHistory.dialog.libraryTitle", { time })}
      pendingRun={usePendingLibraryRun(instanceId)}
    />
  )
}
