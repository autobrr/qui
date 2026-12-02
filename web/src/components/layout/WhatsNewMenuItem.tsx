/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { warmWhatsNew } from "@/components/whats-new/warm"
import { WhatsNewIcon } from "@/components/whats-new/WhatsNewIcon"
import { useWhatsNewPrompt } from "@/hooks/useWhatsNewPrompt"
import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

export function WhatsNewTabBadge() {
  const release = useWhatsNewPrompt()
  if (!release) return null
  return (
    <span className="absolute -top-1 -right-2 flex h-4 w-4 items-center justify-center rounded-md bg-info text-background">
      <WhatsNewIcon className="h-2.5 w-2.5" />
    </span>
  )
}

export function WhatsNewMenuItem() {
  const { t } = useTranslation("common")
  const release = useWhatsNewPrompt()
  if (!release) return null
  warmWhatsNew(release.body)
  return (
    <>
      <DropdownMenuItem asChild>
        <Link to="/settings" search={{ tab: "application", modal: "running-notes" }} className="flex items-center gap-2 text-info focus:text-info">
          <WhatsNewIcon className="h-4 w-4" />
          <div className="flex flex-col">
            <span className="font-medium">{t("updateBanner.whatsNew")}</span>
            <span className="text-10 opacity-80">{t("updateBanner.updatedTo", { version: release.tag_name })}</span>
          </div>
        </Link>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  )
}
