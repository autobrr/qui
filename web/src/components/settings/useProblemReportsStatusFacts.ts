/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import type { Fact } from "@/components/kit/Facts"
import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import type { ApplicationInfo } from "@/types"

export function useProblemReportsStatusFacts(info: Pick<ApplicationInfo, "problemReports"> | undefined): Fact[] {
  const { t } = useTranslation("settings")
  const shown = useExperimentalFeature("problemReports")
  if (!shown || !info) return []

  const label = t("application.build.problemReports")
  return [info.problemReports
    ? { label, value: t("application.build.problemReportsOn") }
    : { label, value: t("application.build.problemReportsOff"), hint: t("application.build.problemReportsSetInConfig") }]
}
