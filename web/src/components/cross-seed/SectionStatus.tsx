/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { SectionStateMark } from "@/components/cross-seed/SectionStateMark"
import type { CrossSeedTab } from "@/components/cross-seed/tabs"
import {
  crossSeedRunsQuery,
  crossSeedSearchSettingsQuery,
  crossSeedSearchStatusQuery,
  crossSeedStatusQuery,
  seasonPackRunsQuery,
  useCrossSeedSearchSettings,
  useCrossSeedSearchStatus,
  useCrossSeedStatus
} from "@/hooks/useCrossSeedSettings"
import { dirScanDirectoriesQuery, dirScanSettingsQuery, useDirScanRunning, useDirScanSettings } from "@/hooks/useDirScan"
import type { CrossSeedAutomationSettings } from "@/types"

export type SectionState = "running" | "failed" | "on" | "off"

export interface SectionStateInput {
  settings: Pick<CrossSeedAutomationSettings, "enabled" | "seasonPackEnabled" | "seasonPackAutomationEnabled"> | undefined
  rssRunning: boolean
  rssLastRunFailed: boolean
  libraryRunning: boolean
  libraryScheduled: boolean | undefined
  dirScanRunning: boolean
  dirScanEnabled: boolean | undefined
}

function switchState(on: boolean | undefined): SectionState | undefined {
  if (on === undefined) return undefined
  return on ? "on" : "off"
}

export function crossSeedSectionStates(input: SectionStateInput): Partial<Record<CrossSeedTab, SectionState>> {
  const { settings } = input
  return {
    rss: input.rssRunning ? "running" : input.rssLastRunFailed ? "failed" : switchState(settings?.enabled),
    library: input.libraryRunning ? "running" : switchState(input.libraryScheduled),
    directories: input.dirScanRunning ? "running" : switchState(input.dirScanEnabled),
    "season-packs": switchState(settings && (settings.seasonPackEnabled || settings.seasonPackAutomationEnabled)),
  }
}

export function useCrossSeedSectionStatus(settings: CrossSeedAutomationSettings | undefined): (tab: CrossSeedTab) => ReactNode {
  const { data: status } = useCrossSeedStatus()
  const { data: searchStatus } = useCrossSeedSearchStatus()
  const { data: searchSettings } = useCrossSeedSearchSettings()
  const { data: dirScanSettings } = useDirScanSettings()
  const dirScanRunning = useDirScanRunning()

  const states = crossSeedSectionStates({
    settings,
    rssRunning: status?.running ?? false,
    rssLastRunFailed: status?.lastRun?.status === "failed",
    libraryRunning: searchStatus?.running ?? false,
    libraryScheduled: searchSettings?.scheduleEnabled,
    dirScanRunning,
    dirScanEnabled: dirScanSettings?.enabled,
  })

  return (tab) => {
    const state = states[tab]
    return state && <SectionStateMark state={state} />
  }
}

export function prefetchCrossSeedSection(client: QueryClient, tab: CrossSeedTab) {
  switch (tab) {
    case "rss":
      void client.prefetchQuery(crossSeedStatusQuery)
      void client.prefetchQuery(crossSeedRunsQuery)
      return
    case "library":
      void client.prefetchQuery(crossSeedSearchSettingsQuery)
      void client.prefetchQuery(crossSeedSearchStatusQuery)
      return
    case "directories":
      void client.prefetchQuery(dirScanSettingsQuery)
      void client.prefetchQuery(dirScanDirectoriesQuery)
      return
    case "season-packs":
      void client.prefetchQuery(seasonPackRunsQuery)
  }
}
