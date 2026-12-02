/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useContext } from "react"
import { useTranslation } from "react-i18next"

import { DatabaseShrinkContext } from "@/hooks/useDatabaseShrink"
import { systemNoticeRoutes, type SystemNoticeRoute } from "@/lib/system-notice"

export type SystemNoticeAction = { label: string } & (SystemNoticeRoute | { run: () => void; pending: boolean })

export type SystemNoticeDescription = {
  short: string
  title: string
  effect: string
  fix: string
  menuFix: string
  action?: SystemNoticeAction
  logLink: boolean
}

type TextField = Exclude<keyof SystemNoticeDescription, "action" | "logLink">

export function useSystemNoticeDescription(kind: string, reason?: string): SystemNoticeDescription {
  const { t } = useTranslation("common")
  const shrink = useContext(DatabaseShrinkContext)
  const text = (field: TextField) => t([
    ...(reason ? [`systemNotice.kinds.${kind}.reasons.${reason}.${field}`] : []),
    `systemNotice.kinds.${kind}.${field}`,
    `systemNotice.unknown.${field}`,
  ])
  const route = systemNoticeRoutes[kind]
  const action = (): SystemNoticeAction | undefined => {
    if (route) {
      return { ...route, label: t([`systemNotice.kinds.${kind}.action`, "systemNotice.actionFallback"]) }
    }
    if (kind === "shrink_failed" && shrink) {
      return { label: t("systemNotice.actions.tryAgain"), run: () => void shrink.requestShrink(), pending: shrink.pending }
    }
    return undefined
  }

  return {
    short: text("short"),
    title: text("title"),
    effect: text("effect"),
    fix: text("fix"),
    menuFix: text("menuFix"),
    action: action(),
    logLink: kind === "shrink_failed" && reason !== "disk_full" && reason !== "locked",
  }
}
