/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useHasPremiumAccess } from "@/hooks/useLicense"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { Check, Heart } from "lucide-react"
import { useTranslation } from "react-i18next"
import { openSupport } from "./open"
import { ReminderPill } from "./SupportReminder"
import { useSupportReminder, useSupportShortcutHidden } from "./reminder"

const WORD_QUERY = "(min-width: 1280px)"

function SupportMark({ supporter, worded }: { supporter: boolean; worded: boolean }) {
  const { t } = useTranslation("common")
  if (worded) {
    return (
      <span className="flex h-7 items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 pr-3 pl-2.5 text-xs font-medium">
        <Heart className="h-3.5 w-3.5 fill-current text-red-500" />
        {t("support.supporter.badge")}
      </span>
    )
  }
  if (supporter) {
    return (
      <span className="relative flex">
        <Heart className="h-4 w-4 fill-current text-red-500" />
        <span className="absolute -right-1.5 -bottom-1.5 flex h-3 w-3 items-center justify-center rounded-full bg-foreground ring-2 ring-background">
          <Check className="h-2 w-2 text-background" strokeWidth={4} />
        </span>
      </span>
    )
  }
  return <Heart className="h-4 w-4 fill-current text-red-500" />
}

export function SupportButtonPlaceholder({ supporter }: { supporter: boolean }) {
  const worded = useMediaQuery(WORD_QUERY) && supporter
  if (useSupportShortcutHidden()) return null
  return (
    <div className={cn("flex h-9 shrink-0 items-center justify-center", worded ? "px-1" : "w-9")}>
      <SupportMark supporter={supporter} worded={worded} />
    </div>
  )
}

export function SupportButton() {
  const { t } = useTranslation("common")
  const { isSupporter } = useHasPremiumAccess()
  const reminder = useSupportReminder()
  const wide = useMediaQuery(WORD_QUERY)
  if (reminder.shortcutHidden) return null
  if (reminder.due && wide) return <ReminderPill days={reminder.days} />

  const worded = isSupporter && wide
  const label = isSupporter ? t("support.supporter.title") : t("support.title")

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size={worded ? "sm" : "icon"}
          className={cn("hover:bg-muted transition-colors", worded && "h-9 rounded-full px-1 hover:bg-transparent")}
          aria-label={label}
          onClick={() => openSupport(reminder.due ? reminder.days : null)}
        >
          <SupportMark supporter={isSupporter} worded={worded} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
