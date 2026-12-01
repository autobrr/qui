/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"
import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpDown,
  ArrowUpToLine,
  Blocks,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FastForward,
  FileUp,
  FolderOpen,
  Gauge,
  GitBranch,
  Radio,
  Search,
  Settings2,
  Share2,
  Sprout
} from "lucide-react"
import type { BulkActionPick } from "../bulk-actions/bulk-action-state"
import type { MobileActionGroupId, MobileActionId, MobileFlagActionId } from "./mobile-actions-state"

// i18n-namespace: torrents

export function renderActionIcon(id: MobileActionId, className: string) {
  switch (id) {
    case "recheck":
      return <CheckCircle2 className={className} aria-hidden="true" />
    case "reannounce":
      return <Radio className={className} aria-hidden="true" />
    case "forceStart":
      return <FastForward className={className} aria-hidden="true" />
    case "sequentialDownload":
      return <Blocks className={className} aria-hidden="true" />
    case "autoTmm":
      return <Settings2 className={className} aria-hidden="true" />
    case "topPriority":
      return <ArrowUpToLine className={className} aria-hidden="true" />
    case "increasePriority":
      return <ChevronUp className={className} aria-hidden="true" />
    case "decreasePriority":
      return <ChevronDown className={className} aria-hidden="true" />
    case "bottomPriority":
      return <ArrowDownToLine className={className} aria-hidden="true" />
    case "filterCrossSeeds":
      return <GitBranch className={className} aria-hidden="true" />
    case "searchCrossSeeds":
      return <Search className={className} aria-hidden="true" />
    case "manualCrossSeed":
      return <FileUp className={className} aria-hidden="true" />
    case "setShareLimit":
      return <Sprout className={className} aria-hidden="true" />
    case "setSpeedLimits":
      return <Gauge className={className} aria-hidden="true" />
    case "setLocation":
      return <FolderOpen className={className} aria-hidden="true" />
    case "transfer":
      return <ArrowRightLeft className={className} aria-hidden="true" />
    case "share":
      return <Share2 className={className} aria-hidden="true" />
    case "export":
      return <Download className={className} aria-hidden="true" />
  }
}

export function renderGroupIcon(id: MobileActionGroupId) {
  const className = "h-4 w-4 shrink-0 text-muted-foreground"
  switch (id) {
    case "control":
      return <Settings2 className={className} aria-hidden="true" />
    case "queue":
      return <ArrowUpDown className={className} aria-hidden="true" />
    case "crossseed":
      return <GitBranch className={className} aria-hidden="true" />
    case "limits":
      return <Gauge className={className} aria-hidden="true" />
    case "transfer":
      return <ArrowRightLeft className={className} aria-hidden="true" />
  }
}

export function groupTitle(group: MobileActionGroupId, t: TFunction<"torrents">): string {
  switch (group) {
    case "control":
      return t("mobileCards.actionsSheet.groups.control")
    case "queue":
      return t("managementBar.queuePriority")
    case "crossseed":
      return t("common:nav.crossSeed")
    case "limits":
      return t("mobileCards.actionsSheet.groups.limits")
    case "transfer":
      return t("mobileCards.actionsSheet.groups.transfer")
  }
}

export function actionLabel(id: MobileActionId, count: number, t: TFunction<"torrents">): string {
  switch (id) {
    case "recheck":
      return t("managementBar.forceRecheck")
    case "reannounce":
      return t("managementBar.reannounce")
    case "forceStart":
      return t("contextMenu.forceStart")
    case "sequentialDownload":
      return t("mobileCards.actionsSheet.flags.sequentialDownload")
    case "autoTmm":
      return t("mobileCards.actionsSheet.flags.autoTmm")
    case "topPriority":
      return t("managementBar.topPriority")
    case "increasePriority":
      return t("managementBar.increasePriority")
    case "decreasePriority":
      return t("managementBar.decreasePriority")
    case "bottomPriority":
      return t("managementBar.bottomPriority")
    case "filterCrossSeeds":
      return t("contextMenu.filterCrossSeeds")
    case "searchCrossSeeds":
      return t("contextMenu.searchCrossSeeds")
    case "manualCrossSeed":
      return t("contextMenu.manualCrossSeed")
    case "setShareLimit":
      return t("contextMenu.setShareLimits")
    case "setSpeedLimits":
      return t("contextMenu.setSpeedLimits")
    case "setLocation":
      return t("managementBar.setLocation")
    case "transfer":
      return t("contextMenu.transferToInstance")
    case "share":
      return t("contextMenu.shareWithSomeone")
    case "export":
      return count > 1 ? t("contextMenu.exportTorrents", { count }) : t("contextMenu.exportTorrent")
  }
}

export function actionShortLabel(id: MobileActionId, t: TFunction<"torrents">): string {
  switch (id) {
    case "recheck":
      return t("mobileCards.actionsSheet.shortLabels.recheck")
    case "reannounce":
      return t("mobileCards.actionsSheet.shortLabels.reannounce")
    case "forceStart":
      return t("mobileCards.actionsSheet.shortLabels.forceStart")
    case "sequentialDownload":
      return t("mobileCards.actionsSheet.shortLabels.sequentialDownload")
    case "autoTmm":
      return t("mobileCards.actionsSheet.shortLabels.autoTmm")
    case "topPriority":
      return t("mobileCards.actionsSheet.shortLabels.topPriority")
    case "increasePriority":
      return t("mobileCards.actionsSheet.shortLabels.increasePriority")
    case "decreasePriority":
      return t("mobileCards.actionsSheet.shortLabels.decreasePriority")
    case "bottomPriority":
      return t("mobileCards.actionsSheet.shortLabels.bottomPriority")
    case "filterCrossSeeds":
      return t("mobileCards.actionsSheet.shortLabels.filterCrossSeeds")
    case "searchCrossSeeds":
      return t("mobileCards.actionsSheet.shortLabels.searchCrossSeeds")
    case "manualCrossSeed":
      return t("mobileCards.actionsSheet.shortLabels.manualCrossSeed")
    case "setShareLimit":
      return t("mobileCards.actionsSheet.shortLabels.setShareLimit")
    case "setSpeedLimits":
      return t("mobileCards.actionsSheet.shortLabels.setSpeedLimits")
    case "setLocation":
      return t("mobileCards.actionsSheet.shortLabels.setLocation")
    case "transfer":
      return t("mobileCards.actionsSheet.shortLabels.transfer")
    case "share":
      return t("mobileCards.actionsSheet.shortLabels.share")
    case "export":
      return t("mobileCards.actionsSheet.shortLabels.export")
  }
}

export function flagBulkAction(flag: MobileFlagActionId, enable: boolean): BulkActionPick {
  switch (flag) {
    case "forceStart":
      return { action: "forceStart", enable }
    case "sequentialDownload":
      return { action: "toggleSequentialDownload", enable }
    case "autoTmm":
      return { action: "toggleAutoTMM", enable }
  }
}
