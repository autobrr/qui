/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { prefetchSettingsSection } from "@/components/settings/settings-prefetch"
import { SETTINGS_TABS, type SettingsTab } from "@/components/settings/tabs"
import { warmWhenSignedIn } from "@/lib/query-client"
import { Settings } from "@/pages/Settings"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { z } from "zod"

const settingsSearchSchema = z.object({
  tab: z.enum(SETTINGS_TABS).optional().catch(undefined),
  modal: z.enum(["add-instance", "theme-menu", "whats-new", "running-notes"]).optional().catch(undefined),
  checkout: z.enum(["success"]).optional().catch(undefined),
  status: z.string().optional().catch(undefined),
  payment_id: z.string().optional().catch(undefined),
})

export type SettingsSearch = z.infer<typeof settingsSearchSchema>

export const Route = createFileRoute("/_authenticated/settings")({
  staticData: {
    title: { titleKey: "nav.settings", titleNs: "common" },
  },
  validateSearch: settingsSearchSchema,
  loaderDeps: ({ search }) => ({ tab: search.tab }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    if (deps.tab) prefetchSettingsSection(client, deps.tab)
  }),
  component: SettingsRoute,
})

function SettingsRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const router = useRouter()

  const handleSearchChange = (newSearch: SettingsSearch, options?: { replace: boolean }) => {
    navigate({
      search: newSearch,
      replace: options?.replace ?? true,
    })
  }

  const tabHref = (tab: SettingsTab) => router.history.createHref(router.buildLocation({ to: "/settings", search: { tab } }).publicHref)

  return <Settings search={search} onSearchChange={handleSearchChange} tabHref={tabHref} />
}
