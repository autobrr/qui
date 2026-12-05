/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { RSSAutoDownloadRule } from "@/types"

import { RulesTab } from "./RulesTab"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const saves = vi.hoisted(() => ({ reject: new Array<(error: Error) => void>() }))
vi.mock("@/lib/api", () => ({
  api: {
    getRSSRules: () => new Promise(() => {}),
    getRSSMatchingArticles: () => new Promise(() => {}),
    setRSSRule: () => new Promise((_resolve, reject) => saves.reject.push(reject)),
  },
}))

const rule: RSSAutoDownloadRule = {
  enabled: true, priority: 0, useRegex: false, mustContain: "1080p", mustNotContain: "", affectedFeeds: [],
  ignoreDays: 0, smartFilter: false, previouslyMatchedEpisodes: [],
}

function renderRules() {
  saves.reject.length = 0
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <RulesTab
          instanceId={1}
          rulesData={{ "Built rule A": rule, "Built rule B": rule }}
          rulesLoading={false}
          rulesIsError={false}
          rulesError={null}
          onRetry={vi.fn()}
          onAddRule={vi.fn()}
          onRuleSelect={vi.fn()}
          feedsData={{}}
          categories={{}}
          tags={[]}
        />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

describe("RulesTab", () => {
  it("says that a saved rule failed after the user opened another rule, and does not open that other rule again", async () => {
    renderRules()
    const [editA, editB] = screen.getAllByRole("button", { name: "Edit rule" })

    fireEvent.click(editA)
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save Changes" }))
    await waitFor(() => expect(saves.reject).toHaveLength(1))
    fireEvent.click(editB)
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    act(() => saves.reject[0](new Error("qBittorrent refused the rule")))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to update rule", { description: "qBittorrent refused the rule" }))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("keeps Save Changes off in a rule opened again while its earlier save waits, so the older save cannot land last", async () => {
    renderRules()
    const [editA] = screen.getAllByRole("button", { name: "Edit rule" })

    fireEvent.click(editA)
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save Changes" }))
    await waitFor(() => expect(saves.reject).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(editA)
    const save = within(await screen.findByRole("dialog")).getByRole<HTMLButtonElement>("button", { name: "Save Changes" })

    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(saves.reject).toHaveLength(1)

    act(() => saves.reject[0](new Error("qBittorrent refused the rule")))

    await waitFor(() => expect(save.disabled).toBe(false))
  })

  it("says that a rule switch failed after the user switched another rule", async () => {
    renderRules()
    const [switchA, switchB] = screen.getAllByRole("switch")

    fireEvent.click(switchA)
    fireEvent.click(switchB)
    await waitFor(() => expect(saves.reject).toHaveLength(2))

    act(() => saves.reject[0](new Error("qBittorrent refused the switch")))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to update rule", { description: "qBittorrent refused the switch" }))
  })
})
