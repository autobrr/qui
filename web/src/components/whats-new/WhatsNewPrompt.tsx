/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { LazyWhatsNewDialog } from "@/components/whats-new/LazyWhatsNewDialog"
import { WhatsNewIcon } from "@/components/whats-new/WhatsNewIcon"
import { warmWhatsNew } from "@/components/whats-new/warm"
import { useRunningRelease } from "@/hooks/useRunningRelease"
import { collapseRowClassName } from "@/lib/utils"
import { Link } from "@tanstack/react-router"
import { X } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

const rowClassName = "flex h-full min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-1.5 text-sm -outline-offset-2 short:py-1 short:text-13/5"

export function WhatsNewPrompt({ iconOnly, openInSettings }: { iconOnly: boolean; openInSettings: boolean }) {
  const { t } = useTranslation("common")
  const { release, dismissPrompt } = useRunningRelease()
  const [notesOpen, setNotesOpen] = useState(false)

  if (!release) return null
  if (release.prompt) warmWhatsNew(release.body)

  const openNotes = () => {
    setNotesOpen(true)
    dismissPrompt()
  }

  const rowContent = (
    <>
      <WhatsNewIcon className="h-4 w-4 shrink-0" />
      <span className="flex min-w-0 flex-col text-left">
        <span className="font-semibold">{t("updateBanner.whatsNew")}</span>{" "}
        <span className="text-10 opacity-80 [overflow-wrap:anywhere]">{t("updateBanner.updatedTo", { version: release.tag_name })}</span>
      </span>
    </>
  )

  return (
    <>
      {release.prompt && (
        <div>
          <div inert={iconOnly} className={collapseRowClassName(iconOnly)}>
            <div className="min-h-0 overflow-hidden">
              <div className="group mb-3 flex items-center rounded-md text-info hover:bg-sidebar-accent">
                {openInSettings ? (
                  <Link to="/settings" search={{ tab: "application", modal: "whats-new" }} className={rowClassName}>
                    {rowContent}
                  </Link>
                ) : (
                  <button type="button" onClick={openNotes} className={rowClassName}>
                    {rowContent}
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismissPrompt}
                  className="mr-1.5 grid size-6 shrink-0 place-items-center rounded text-info hover:text-foreground pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100"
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
                    aria-label={t("updateBanner.whatsNew")}
                    className="mb-3 flex h-8 items-center rounded-md px-3 text-info -outline-offset-2 hover:bg-sidebar-accent short:h-7"
                  >
                    <WhatsNewIcon className="h-4 w-4" />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {t("updateBanner.whatsNew")}
                  <span className="block opacity-70">{t("updateBanner.updatedTo", { version: release.tag_name })}</span>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      )}
      <LazyWhatsNewDialog release={release} open={notesOpen} onOpenChange={setNotesOpen} />
    </>
  )
}
