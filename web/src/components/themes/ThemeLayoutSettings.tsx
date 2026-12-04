/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { getStoredVariation } from "@/hooks/usePersistedThemeVariation"
import {
  removeMobileThemeSlot,
  setThemeLocalOnly,
  storedThemeSelection,
  useCanWriteThemeSlots,
  useThemeLocalOnly,
  writeThemeSlot
} from "@/hooks/useThemeSettingsSync"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import type { ThemeSlots } from "@/types"
import { getCurrentTheme, getCurrentThemeMode } from "@/utils/theme"

const themeSettingsKey = ["theme-settings"]

export function ThemeLayoutSettings() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const localOnly = useThemeLocalOnly()
  const canWriteSlots = useCanWriteThemeSlots()
  const writing = useRef(false)
  const { data } = useQuery({
    queryKey: themeSettingsKey,
    queryFn: () => api.getThemeSettings(),
  })
  const split = Boolean(data?.mobile)

  const setSplit = async (on: boolean) => {
    if (writing.current) return
    writing.current = true
    const appliedId = getCurrentTheme().id
    const current = storedThemeSelection(getCurrentThemeMode(), appliedId, getStoredVariation(appliedId) ?? undefined)
    const rollback = await patchCache<ThemeSlots>(queryClient, themeSettingsKey, (slots) => ({ ...slots, mobile: on ? current : undefined }))
    try {
      if (on) {
        if (!data?.default) await writeThemeSlot(current, "default")
        await writeThemeSlot(current, "mobile")
      } else {
        await removeMobileThemeSlot()
      }
    } catch {
      rollback()
      toast.error(t("themes.layout.saveError"))
    } finally {
      writing.current = false
    }
    await queryClient.invalidateQueries({ queryKey: themeSettingsKey })
  }

  const splitNotes = [localOnly && t("themes.layout.splitNeedsSync"), split && t("themes.layout.mobileSplitOffWarning")].filter(Boolean).join(" ")

  return (
    <div className="space-y-4">
      <SwitchRow
        label={t("themes.layout.mobileSplit")}
        help={t("themes.layout.mobileSplitHelp")}
        description={splitNotes}
        checked={split}
        disabled={!data || !canWriteSlots}
        onCheckedChange={(on) => void setSplit(on)}
      />
      <SwitchRow
        label={t("themes.layout.localOnly")}
        help={t("themes.layout.localOnlyHelp")}
        checked={localOnly}
        onCheckedChange={setThemeLocalOnly}
      />
    </div>
  )
}
