/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SettingsPending } from "@/components/layout/PendingPages"
import { SETTINGS_TABS, type SettingsTab } from "@/components/settings/tabs"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { pickEnum, pickString } from "@/lib/search-params"
import { createFileRoute } from "@tanstack/react-router"

const SETTINGS_MODALS = ["add-instance", "theme-menu", "whats-new", "running-notes"] as const
const SETTINGS_CHECKOUT = ["success"] as const

export interface SettingsSearch {
  tab?: SettingsTab
  modal?: (typeof SETTINGS_MODALS)[number]
  checkout?: (typeof SETTINGS_CHECKOUT)[number]
  status?: string
  payment_id?: string
  variant?: string
}

function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const out: SettingsSearch = {}
  const tab = pickEnum(search.tab, SETTINGS_TABS)
  const modal = pickEnum(search.modal, SETTINGS_MODALS)
  const checkout = pickEnum(search.checkout, SETTINGS_CHECKOUT)
  const status = pickString(search.status)
  const paymentId = pickString(search.payment_id)
  if (tab !== undefined) out.tab = tab
  if (modal !== undefined) out.modal = modal
  if (checkout !== undefined) out.checkout = checkout
  if (status !== undefined) out.status = status
  if (paymentId !== undefined) out.payment_id = paymentId
  const variant = pickString(search.variant)
  if (variant !== undefined) out.variant = variant
  return out
}

export const Route = createFileRoute("/_authenticated/settings")({
  staticData: {
    title: { titleKey: "nav.settings", titleNs: "common" },
  },
  validateSearch: validateSettingsSearch,
  loaderDeps: ({ search }) => ({ tab: search.tab }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    if (deps.tab) {
      const tab = deps.tab
      void import("@/components/settings/settings-prefetch").then(m => m.prefetchSettingsSection(client, tab))
    }
  }),
  component: lazyPage(() => import("@/pages/Settings"), "SettingsRoute", ["settings", "instances", "torrents", "shares", "transfers"]),
  pendingComponent: SettingsPending,
})
