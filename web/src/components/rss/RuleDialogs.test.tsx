/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { server } from "@/test/msw/server"
import { AddRuleDialog } from "./RuleDialogs"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } }),
}))

const title = "Show.S01E01.1080p.WEB-DL-GRP"

function renderDialog(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AddRuleDialog instanceId={1} open onOpenChange={vi.fn()} feedsData={{}} categories={{}} tags={[]} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return queryClient
}

describe("AddRuleDialog preview", () => {
  it.each([
    { name: "the matches of the unsaved rule", status: 200, shown: title, hidden: "rulePreview.failed" },
    { name: "a failure, not an empty list, when the preview fails", status: 500, shown: "rulePreview.failed", hidden: "rulePreview.noMatching" },
  ])("shows $name", async ({ status, shown, hidden }) => {
    const sent: unknown[] = []
    server.use(
      http.post("*/api/instances/1/rss/rule-preview", async ({ request }) => {
        sent.push(await request.json())
        return status === 200 ? HttpResponse.json({ Feed: [title] }) : HttpResponse.json({ error: "Failed to preview RSS rule" }, { status })
      })
    )
    renderDialog()

    fireEvent.change(screen.getByLabelText("ruleForm.mustContain"), { target: { value: "Show" } })
    fireEvent.click(screen.getByRole("button", { name: "rules.previewMatches" }))

    expect(await screen.findByText(shown)).toBeTruthy()
    expect(screen.queryByText(hidden)).toBeNull()
    expect(sent).toEqual([{ rule: expect.objectContaining({ mustContain: "Show", enabled: true }) }])
  })

  it("asks again on each click, so a failed preview can succeed when the user tries again", async () => {
    let calls = 0
    server.use(
      http.post("*/api/instances/1/rss/rule-preview", () => {
        calls++
        return calls === 1 ? HttpResponse.json({ error: "Failed to preview RSS rule" }, { status: 500 }) : HttpResponse.json({ Feed: [title] })
      })
    )
    renderDialog()

    fireEvent.click(screen.getByRole("button", { name: "rules.previewMatches" }))
    expect(await screen.findByText("rulePreview.failed")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "actions.close" }))
    await waitFor(() => expect(screen.queryByText("rulePreview.failed")).toBeNull())
    fireEvent.click(screen.getByRole("button", { name: "rules.previewMatches" }))

    expect(await screen.findByText(title)).toBeTruthy()
    expect(calls).toBe(2)
  })

  it("asks qBittorrent again when the dialog is opened again with the same rule, so new articles show", async () => {
    let calls = 0
    server.use(
      http.post("*/api/instances/1/rss/rule-preview", () => {
        calls++
        return HttpResponse.json({ Feed: [calls === 1 ? title : "Show.S01E02.1080p.WEB-DL-GRP"] })
      })
    )
    const queryClient = renderDialog()
    fireEvent.click(screen.getByRole("button", { name: "rules.previewMatches" }))
    expect(await screen.findByText(title)).toBeTruthy()

    cleanup()
    renderDialog(queryClient)
    fireEvent.click(screen.getByRole("button", { name: "rules.previewMatches" }))

    expect(await screen.findByText("Show.S01E02.1080p.WEB-DL-GRP")).toBeTruthy()
    expect(calls).toBe(2)
  })

  it.each([
    { name: "answered", status: 200, shown: title },
    { name: "failed", status: 500, shown: "rulePreview.failed" },
  ])("sends no second preview when the connection comes back after one that $name", async ({ status, shown }) => {
    let calls = 0
    server.use(
      http.post("*/api/instances/1/rss/rule-preview", () => {
        calls++
        return status === 200 ? HttpResponse.json({ Feed: [title] }) : HttpResponse.json({ error: "Failed to preview RSS rule" }, { status })
      })
    )
    const queryClient = renderDialog()
    fireEvent.click(screen.getByRole("button", { name: "rules.previewMatches" }))
    expect(await screen.findByText(shown)).toBeTruthy()

    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))

    expect(calls).toBe(1)
  })
})
