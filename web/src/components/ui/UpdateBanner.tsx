/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstallUpdateButton } from "@/components/settings/InstallUpdateButton"
import { RestartOverlay } from "@/components/settings/RestartOverlay"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { LazyWhatsNewDialog } from "@/components/whats-new/LazyWhatsNewDialog"
import { WhatsNewPrompt } from "@/components/whats-new/WhatsNewPrompt"
import { warmWhatsNew } from "@/components/whats-new/warm"
import { useSelfUpdate } from "@/hooks/useSelfUpdate"
import { useUpdateBannerDismissed } from "@/hooks/useUpdateBannerDismissed"
import { api } from "@/lib/api"
import { collapseRowClassName } from "@/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Download, X } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

const rowClassName = "flex h-full min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-1.5 text-sm font-medium -outline-offset-2 short:py-1 short:text-13/5"

export function UpdateBanner({ iconOnly = false, installInSettings = false }: { iconOnly?: boolean; installInSettings?: boolean }) {
  const { t } = useTranslation("common")
  const [dismissed, dismiss] = useUpdateBannerDismissed()
  const selfUpdate = useSelfUpdate()
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)

  const { data: updateInfo } = useQuery({
    queryKey: ["latest-version"],
    queryFn: () => api.getLatestVersion(),
    refetchInterval: 2 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  })

  if (updateInfo && !dismissed) warmWhatsNew(updateInfo.body)

  const rowContent = updateInfo && (
    <>
      <Download className="h-4 w-4 shrink-0" />
      <span className="flex min-w-0 flex-col text-left">
        <span>{t("updateBanner.updateAvailable")}</span>{" "}
        <span className="text-10 opacity-80 [overflow-wrap:anywhere]">{updateInfo.tag_name}</span>
      </span>
    </>
  )

  return (
    <>
      {!dismissed && updateInfo && (
        <div>
          <div inert={iconOnly} className={collapseRowClassName(iconOnly)}>
            <div className="min-h-0 overflow-hidden">
              <div className="group mb-3 flex items-center rounded-md text-success hover:bg-sidebar-accent">
                {installInSettings ? (
                  <Link to="/settings" search={{ tab: "application", modal: "whats-new" }} className={rowClassName}>
                    {rowContent}
                  </Link>
                ) : (
                  <button type="button" onClick={() => setWhatsNewOpen(true)} className={rowClassName}>
                    {rowContent}
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismiss}
                  className="mr-1.5 grid size-6 shrink-0 place-items-center rounded text-success hover:text-foreground pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                  <span className="sr-only">{t("updateBanner.dismiss")}</span>
                </button>
              </div>
            </div>
          </div>
          <div inert={!iconOnly} className={collapseRowClassName(!iconOnly)}>
            <div className="min-h-0 overflow-hidden">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    to="/settings"
                    search={{ tab: "application", modal: "whats-new" }}
                    aria-label={t("updateBanner.updateAvailable")}
                    className="mb-3 flex h-8 items-center rounded-md px-3 text-success -outline-offset-2 hover:bg-sidebar-accent short:h-7"
                  >
                    <Download className="h-4 w-4" />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {t("updateBanner.updateAvailable")}
                  <span className="block opacity-70">{t("updateBanner.versionAvailable", { version: updateInfo.tag_name })}</span>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      )}
      {updateInfo === null && <WhatsNewPrompt iconOnly={iconOnly} openInSettings={installInSettings} />}
      {updateInfo && (
        <LazyWhatsNewDialog
          release={updateInfo}
          currentVersion={selfUpdate.currentVersion}
          open={whatsNewOpen}
          onOpenChange={setWhatsNewOpen}
          action={<InstallUpdateButton selfUpdate={selfUpdate} release={updateInfo} />}
        />
      )}
      <RestartOverlay state={selfUpdate.overlay} update={selfUpdate.update} />
    </>
  )
}
