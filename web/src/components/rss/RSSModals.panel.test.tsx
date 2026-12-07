/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState, type ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { stubPhone } from "@/test/stubPhone"
import type { RSSAutoDownloadRule } from "@/types"

const mocks = vi.hoisted(() => ({
  addFeed: { isPending: false, mutateAsync: vi.fn() },
  addFolder: { isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) },
  setRule: { isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) },
  pendingRules: new Set<string>(),
  dateFormatters: { formatDate: (value: Date) => value.toISOString() },
  translation: { t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => mocks.dateFormatters,
}))
vi.mock("@/hooks/useRSS", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useRSS")>(),
  useAddRSSFeed: () => mocks.addFeed,
  useAddRSSFolder: () => mocks.addFolder,
  useSetRSSRule: () => mocks.setRule,
  usePendingRuleNames: () => mocks.pendingRules,
}))

import { AddFeedDialog, AddFolderDialog } from "./FeedAddDialogs"
import { FeedEditDialog, type FeedEdit } from "./FeedEditDialog"
import { AddRuleDialog, EditRuleDialog } from "./RuleDialogs"

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

function panelShape() {
  if (document.querySelector("[data-vaul-drawer]")) return "drawer"
  if (document.querySelector("[data-slot=\"sheet-content\"]")) return "sheet"
  if (document.querySelector("[data-slot=\"alert-dialog-content\"]")) return "alert dialog"
  if (document.querySelector("[data-slot=\"dialog-content\"]")) return "dialog"
  return "none"
}

function focusedTextField() {
  const active = document.activeElement
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null
}

const sampleRule: RSSAutoDownloadRule = {
  enabled: true,
  priority: 0,
  useRegex: false,
  mustContain: "1080p",
  mustNotContain: "",
  affectedFeeds: [],
  ignoreDays: 0,
  smartFilter: false,
  previouslyMatchedEpisodes: [],
}

afterEach(() => {
  mocks.addFeed.isPending = false
  mocks.pendingRules = new Set<string>()
  vi.clearAllMocks()
})

describe("AddFeedDialog panel shape, touch focus, resize draft, and pending lock", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<AddFeedDialog instanceId={1} open onOpenChange={() => {}} feedsData={undefined} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<AddFeedDialog instanceId={1} open onOpenChange={() => {}} feedsData={undefined} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("keeps the typed feed URL when resizing across 640 px", async () => {
    const resize = stubPhone("upright")
    render(<AddFeedDialog instanceId={1} open onOpenChange={() => {}} feedsData={undefined} />, { wrapper: wrapper() })

    const input = await screen.findByLabelText<HTMLInputElement>("addFeedDialog.feedUrl")
    fireEvent.change(input, { target: { value: "https://feeds.example.invalid/releases.xml" } })

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByLabelText<HTMLInputElement>("addFeedDialog.feedUrl").value).toBe("https://feeds.example.invalid/releases.xml")

    act(() => resize("upright"))
    expect(panelShape()).toBe("sheet")
    expect(screen.getByLabelText<HTMLInputElement>("addFeedDialog.feedUrl").value).toBe("https://feeds.example.invalid/releases.xml")
  })

  it("stays open on Escape while adding a feed", async () => {
    stubPhone("desktop")
    mocks.addFeed.isPending = true
    const onOpenChange = vi.fn()
    render(<AddFeedDialog instanceId={1} open onOpenChange={onOpenChange} feedsData={undefined} />, { wrapper: wrapper() })

    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe("AddFolderDialog panel shape, touch focus, and resize draft", () => {
  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<AddFolderDialog instanceId={1} open onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<AddFolderDialog instanceId={1} open onOpenChange={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("keeps the typed folder path when resizing across 640 px", async () => {
    const resize = stubPhone("upright")
    render(<AddFolderDialog instanceId={1} open onOpenChange={() => {}} />, { wrapper: wrapper() })

    fireEvent.change(await screen.findByLabelText("addFolderDialog.folderPath"), { target: { value: "Linux\\Distros" } })
    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByLabelText<HTMLInputElement>("addFolderDialog.folderPath").value).toBe("Linux\\Distros")
  })
})

describe("FeedEditDialog panel shape, touch focus, and resize draft", () => {
  function EditHarness({ kind }: { kind: FeedEdit["kind"] }) {
    const [edit, setEdit] = useState<FeedEdit>({
      kind,
      path: "Releases",
      initial: kind === "url" ? "https://feeds.example.invalid/old" : "Releases",
      value: kind === "url" ? "https://feeds.example.invalid/old" : "Releases",
      open: true,
    })
    return <FeedEditDialog edit={edit} onChange={setEdit} onSubmit={() => {}} />
  }

  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<EditHarness kind="rename" />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<EditHarness kind="url" />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("keeps the edited URL when resizing across 640 px", async () => {
    const resize = stubPhone("upright")
    render(<EditHarness kind="url" />, { wrapper: wrapper() })

    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "https://feeds.example.invalid/new" } })
    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("https://feeds.example.invalid/new")
  })
})

describe("AddRuleDialog and EditRuleDialog panel shape, touch focus, and resize draft", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, AddRuleDialog opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<AddRuleDialog instanceId={1} open onOpenChange={() => {}} feedsData={undefined} categories={{}} tags={[]} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, EditRuleDialog opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<EditRuleDialog instanceId={1} open onOpenChange={() => {}} ruleName="Weekly" rule={sampleRule} feedsData={undefined} categories={{}} tags={[]} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open in AddRuleDialog on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<AddRuleDialog instanceId={1} open onOpenChange={() => {}} feedsData={undefined} categories={{}} tags={[]} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open in EditRuleDialog on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<EditRuleDialog instanceId={1} open onOpenChange={() => {}} ruleName="Weekly" rule={sampleRule} feedsData={undefined} categories={{}} tags={[]} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("keeps typed drafts in AddRuleDialog and EditRuleDialog across 640 px", async () => {
    const resize = stubPhone("upright")
    const view = render(<AddRuleDialog instanceId={1} open onOpenChange={() => {}} feedsData={undefined} categories={{}} tags={[]} />, { wrapper: wrapper() })

    fireEvent.change(await screen.findByLabelText("addRuleDialog.ruleName"), { target: { value: "Ubuntu ISO" } })
    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByLabelText<HTMLInputElement>("addRuleDialog.ruleName").value).toBe("Ubuntu ISO")

    view.unmount()
    act(() => resize("upright"))
    render(<EditRuleDialog instanceId={1} open onOpenChange={() => {}} ruleName="Weekly" rule={sampleRule} feedsData={undefined} categories={{}} tags={[]} />, { wrapper: wrapper() })

    fireEvent.change(await screen.findByLabelText("ruleForm.mustContain"), { target: { value: "2160p" } })
    act(() => resize("tablet"))
    await waitFor(() => expect(panelShape()).toBe("dialog"))
    expect(screen.getByLabelText<HTMLInputElement>("ruleForm.mustContain").value).toBe("2160p")
  })
})
