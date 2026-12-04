/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { changeLanguage, isLanguageLoading, languageNames, supportedLanguages, type AppLanguage } from "@/i18n"
import { Check, Loader2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

export function LanguageMenuItems() {
  const { i18n } = useTranslation("common")
  const [pending, setPending] = useState<AppLanguage | null>(null)

  const pick = (lng: AppLanguage) => {
    setPending(lng)
    void changeLanguage(lng).finally(() => setPending((current) => (current === lng ? null : current)))
  }

  return supportedLanguages.map((lng) => (
    <DropdownMenuItem
      key={lng}
      aria-busy={pending === lng || undefined}
      onSelect={(event) => {
        if (i18n.language === lng && !isLanguageLoading()) return
        event.preventDefault()
        pick(lng)
      }}
      className="flex items-center justify-between gap-4"
    >
      {languageNames[lng]}
      {pending === lng ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : i18n.language === lng && <Check aria-hidden="true" className="size-3.5" />}
    </DropdownMenuItem>
  ))
}
