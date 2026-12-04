/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  useTranslation: () => ({ t: (key: string) => key }),
}))

const { saving, instancesQuery } = vi.hoisted(() => ({
  saving: { mutate: vi.fn(), isPending: false },
  instancesQuery: {
    instances: [{
      id: 1,
      name: "seedbox",
      isActive: true,
      reannounceSettings: {
        enabled: true,
        initialWaitSeconds: 15,
        reannounceIntervalSeconds: 7,
        maxAgeSeconds: 600,
        maxRetries: 50,
        aggressive: false,
        monitorAll: true,
        excludeCategories: false,
        categories: [],
        excludeTags: false,
        tags: [],
        excludeTrackers: false,
        trackers: [],
      },
    }],
  },
}))

vi.mock("@/components/instances/preferences/use-reannounce-settings", () => ({
  reannounceCategoriesQueryOptions: () => ({ queryKey: ["reannounce-categories"], queryFn: () => ({}) }),
  reannounceTagsQueryOptions: () => ({ queryKey: ["reannounce-tags"], queryFn: () => [] }),
  useSaveReannounceSettings: () => saving,
}))

vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => instancesQuery,
}))

vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({ useDateTimeFormatters: () => ({ formatISOTimestamp: () => "" }) }))
vi.mock("@/hooks/useInstanceTrackers", () => ({ useInstanceTrackers: () => ({ data: undefined }) }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => ({ data: undefined }) }))
vi.mock("@/hooks/useTrackerCustomizations", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useTrackerCustomizations")>(),
  useTrackerCustomizations: () => ({ data: [] }),
}))

import { TrackerReannounceForm } from "@/components/instances/preferences/TrackerReannounceForm"

afterEach(() => {
  saving.isPending = false
  cleanup()
})

function formTree() {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <TrackerReannounceForm instanceId={1} variant="embedded" />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

it("keeps the Monitoring switch off while a save waits, so the save cannot drop a flip", () => {
  const { rerender } = render(formTree())
  const monitoring = () => screen.getByRole<HTMLButtonElement>("switch", { name: "preferences.reannounceOverview.form.enabled" })
  expect(monitoring().disabled).toBe(false)

  saving.isPending = true
  rerender(formTree())

  expect(monitoring().disabled).toBe(true)
})
