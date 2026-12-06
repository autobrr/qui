/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentType } from "react"

import { hasSentProblemReport } from "@/components/problem-reports/report-sent"
import { hasCustomDashboardLayout } from "@/hooks/useDashboardLayout"
import { getDisplayProfiles } from "@/lib/client-settings"

export interface FeatureNoticeEntry {
  id: string
  titleKey: string
  descriptionKey: string
  actionLabelKey: string
  Picture?: ComponentType
  isInUse: () => boolean
}

export const FEATURE_NOTICES = [
  {
    id: "display-profiles",
    titleKey: "torrents:featureNotice.displayProfiles.title",
    descriptionKey: "torrents:featureNotice.displayProfiles.description",
    actionLabelKey: "torrents:featureNotice.displayProfiles.action",
    isInUse: () => getDisplayProfiles().profiles.length > 1,
  },
  {
    id: "problem-reports",
    titleKey: "common:featureNotice.problemReports.title",
    descriptionKey: "common:featureNotice.problemReports.description",
    actionLabelKey: "common:problemReports.reportProblem",
    isInUse: hasSentProblemReport,
  },
  {
    id: "dashboard-layout",
    titleKey: "dashboard:featureNotice.dashboardLayout.title",
    descriptionKey: "dashboard:featureNotice.dashboardLayout.description",
    actionLabelKey: "dashboard:layout.edit",
    isInUse: hasCustomDashboardLayout,
  },
] as const satisfies readonly FeatureNoticeEntry[]

export type FeatureNoticeId = (typeof FEATURE_NOTICES)[number]["id"]
