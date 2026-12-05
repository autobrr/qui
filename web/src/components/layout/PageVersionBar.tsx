/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { useMobileScroll } from "@/contexts/MobileScrollContext"
import { useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { useBootDeferred } from "@/lib/boot-defer"
import { withV } from "@/lib/build-info"
import { isBehind, loadServerBuild, pageBuild, serverBuildQuery } from "@/lib/page-version"
import { hasSelection } from "@/lib/torrent-selection"
import { cn, collapseRowClassName } from "@/lib/utils"

function usePhoneLift(): string {
  const { isFooterVisible } = useMobileScroll()
  const selecting = hasSelection(useTorrentSelectionContext().selection)
  const onInstancePage = useLayoutRoute().state.instanceId !== null

  if (selecting) return "-translate-y-[4.75rem]"
  if (!isFooterVisible) return "-translate-y-3"
  return onInstancePage ? "-translate-y-[8.25rem]" : "-translate-y-[4.75rem]"
}

export function PageVersionBar() {
  const { t } = useTranslation("common")
  const isPhone = useIsMobile()
  const phoneLift = usePhoneLift()
  const deferred = useBootDeferred()
  const [reloading, setReloading] = useState(false)
  const { data: server } = useQuery({ ...serverBuildQuery, enabled: deferred && serverBuildQuery.enabled })
  const page = pageBuild()
  const behind = page !== null && server !== undefined && isBehind(page, server)
  const versionChanged = behind && page.version !== server.version

  const headline = behind && (
    <span className="font-medium">
      {versionChanged ? t("pageVersion.updated", { version: withV(server.version) }) : t("pageVersion.buildChanged")}
    </span>
  )
  const reload = () => {
    if (!behind) return
    setReloading(true)
    void loadServerBuild(server)
  }
  const reloadLabel = reloading ? t("pageVersion.reloading") : t("pageVersion.reload")

  if (isPhone) {
    return (
      <div
        inert={!behind}
        className={cn(
          "pointer-events-none fixed inset-x-0 bottom-[env(safe-area-inset-bottom)] z-40 flex justify-center px-4",
          "transition-transform duration-300 motion-reduce:transition-none",
          phoneLift
        )}
      >
        <div
          className={cn(
            "flex h-11 min-w-0 items-center gap-3 rounded-xl bg-primary pr-1.5 pl-4 text-sm text-primary-foreground shadow-lg",
            "transition duration-300 ease-out motion-reduce:transition-none",
            behind ? "pointer-events-auto" : "translate-y-2 opacity-0"
          )}
        >
          <p role="status" className="min-w-0 truncate">{headline}</p>
          <Button variant="inverted" size="sm" disabled={reloading || !behind} onClick={reload}>
            {reloadLabel}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div inert={!behind} className={collapseRowClassName(!behind)}>
      <div className="min-h-0 overflow-hidden">
        <div className="bg-primary pt-(--app-fade-gap) text-primary-foreground">
          <div className="flex h-9 items-center justify-center gap-3 px-4 text-xs">
            <p role="status" className="min-w-0 truncate">
              {headline}
              {behind && (
                <>
                  {" "}
                  <span className="ml-1 text-primary-foreground/70">
                    {versionChanged ? t("pageVersion.pageShows", { pageVersion: withV(page.version) }) : t("pageVersion.pageShowsPrevious")}
                  </span>
                </>
              )}
            </p>
            <Button variant="inverted" size="xs" disabled={reloading || !behind} onClick={reload}>
              {reloadLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
