/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { api } from "@/lib/api"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useIsAuthed } from "@/hooks/useIsAuthed"
import {
  applyServerSettings,
  getDisplayProfiles,
  markClientSettingsUnavailable,
  onActiveDisplayProfileDeleted,
  readRaw,
  seedAndMarkReady
} from "@/lib/client-settings"
import { displayProfileName } from "@/lib/display-profiles"
import i18n, { changeLanguage, ensureNamespaces, supportedLanguages, type AppLanguage } from "@/i18n"

export function useClientSettingsSync(): void {
  const isAuthed = useIsAuthed()

  useActivityStream(isAuthed)

  const { data, error } = useQuery({
    queryKey: ["client-settings"],
    queryFn: () => api.getClientSettings(),
    enabled: isAuthed,
  })

  useEffect(() => {
    if (error) markClientSettingsUnavailable()
  }, [error])

  useEffect(() => onActiveDisplayProfileDeleted((profile) => {
    void ensureNamespaces(["torrents"]).then(() => {
      const defaultName = displayProfileName(getDisplayProfiles().active, i18n.t("displayProfiles.defaultName", { ns: "torrents" }))
      toast.info(i18n.t("displayProfiles.deletedToast", { ns: "torrents", name: profile.name, defaultName }))
    })
  }), [])

  useEffect(() => {
    if (!data) return
    const changed = applyServerSettings(data)
    if (changed.includes("qui.language")) {
      const language = readRaw("qui.language")
      if (language && supportedLanguages.includes(language as AppLanguage)) {
        void changeLanguage(language as AppLanguage)
      }
    }
    seedAndMarkReady(data)
  }, [data])
}
