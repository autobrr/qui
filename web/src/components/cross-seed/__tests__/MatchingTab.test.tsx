/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  settings: {
    categoryMappingRules: [],
    findIndividualEpisodes: false,
    rescueTitleMismatches: false,
    skipRecheck: false,
    skipPieceBoundarySafetyCheck: true,
    inheritSourceTags: true,
    autoResumeMaxDownloadMb: 50,
  },
  patchSettings: vi.fn(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/components/cross-seed/CategoryMappingRulesEditor", () => ({
  CategoryMappingRulesEditor: ({ onChange }: { onChange: (rules: CategoryMappingRule[]) => void }) => (
    <button type="button" onClick={() => onChange([{ contentType: "movie", categories: [" Movies "] }, { contentType: "tv", categories: [] }])}>
      add rules
    </button>
  ),
}))
vi.mock("@/lib/api", () => ({
  api: {
    getInstances: () => Promise.resolve([]),
    patchCrossSeedSettings: mocks.patchSettings,
  },
}))

import { CROSS_SEED_SETTINGS_KEY, useCrossSeedSettings } from "@/hooks/useCrossSeedSettings"
import type { CategoryMappingRule, CrossSeedAutomationSettings } from "@/types"
import { MatchingTab } from "../MatchingTab"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("MatchingTab save", () => {
  it("sends the matching fields only", async () => {
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MatchingTab settings={mocks.settings as unknown as CrossSeedAutomationSettings} />
      </QueryClientProvider>
    )
    const save = await screen.findByRole("button", { name: "rules.saveChanges" })

    fireEvent.click(screen.getByRole("switch", { name: "rules.safety.skipRecheck" }))
    fireEvent.click(save)

    await waitFor(() => expect(mocks.patchSettings).toHaveBeenCalledTimes(1))
    expect(mocks.patchSettings).toHaveBeenCalledWith({
      categoryMappingRules: [],
      findIndividualEpisodes: false,
      rescueTitleMismatches: false,
      skipRecheck: true,
      skipPieceBoundarySafetyCheck: true,
    })
  })

  it("shows no unsaved change once mapping rules save, though the server answers with them trimmed and an empty one dropped", async () => {
    mocks.patchSettings.mockResolvedValue({ ...mocks.settings, categoryMappingRules: [{ contentType: "movie", categories: ["Movies"] }] })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(CROSS_SEED_SETTINGS_KEY, mocks.settings)
    function Live() {
      const { data } = useCrossSeedSettings()
      return data ? <MatchingTab settings={data as unknown as CrossSeedAutomationSettings} /> : null
    }
    render(
      <QueryClientProvider client={client}>
        <Live />
      </QueryClientProvider>
    )

    fireEvent.click(await screen.findByRole("button", { name: "add rules" }))
    expect(screen.getByText("form.unsaved")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.patchSettings).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText("form.unsaved")).toBeNull())
  })
})
