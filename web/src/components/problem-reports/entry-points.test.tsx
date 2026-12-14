/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { _resetFeatureNoticesForTests, seenKey } from "@/components/feature-notice/due-notice"
import { FEATURE_NOTICES } from "@/components/feature-notice/notices"
import { RouteError } from "@/components/layout/RouteError"
import { _resetProblemReportDraftForTests } from "@/components/problem-reports/draft"
import { ProblemReportHost } from "@/components/problem-reports/LazyProblemReportDialogRoot"
import { clearRecentReportErrors, closeProblemReport, openProblemReport, readProblemReportOpenState } from "@/components/problem-reports/open"
import { ProblemReportDialogRoot, ProblemReportMenuItem } from "@/components/problem-reports/ProblemReportDialog"
import { hasSentProblemReport } from "@/components/problem-reports/report-sent"
import { SidebarProblemReportButton } from "@/components/problem-reports/SidebarProblemReportButton"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { SystemNoticeDetail } from "@/components/ui/SystemNotice"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useBrowserErrors } from "@/hooks/useBrowserErrors"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import "@/i18n"
import { recentBrowserErrors } from "@/lib/browser-errors"
import { _resetClientSettingsForTests, applyServerSettings, readRaw, seedAndMarkReady } from "@/lib/client-settings"
import { authUserQueryKey } from "@/lib/query-client"
import { BRRBIN_URL, sentReportList } from "@/test/brrbin"
import { server } from "@/test/msw/server"
import type { ApplicationInfo, ProblemReportFacts, ProblemReportPayload, ProblemReportSubject, SystemNotice } from "@/types"

const scenario = vi.hoisted(() => ({ isDemo: false, wide: true, sidebarHidden: false }))
vi.mock("@/lib/demo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/demo")>()),
  get isDemo() { return scenario.isDemo },
}))
vi.mock("@/hooks/useMediaQuery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useMediaQuery")>()),
  useMediaQuery: (query: string) => (query === "(min-width: 1024px)" ? scenario.wide : false),
}))
vi.mock("@/hooks/usePersistedSidebarState", () => ({ usePersistedSidebarHidden: () => [scenario.sidebarHidden, () => {}] }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

type Info = Pick<ApplicationInfo, "experimentalFeatures" | "problemReports">

const on: Info = { experimentalFeatures: ["problemReports"], problemReports: true }
const offStates: { when: string; info: Info; demo: boolean }[] = [
  { when: "the Experimental feature is off", info: { experimentalFeatures: [], problemReports: true }, demo: false },
  { when: "Problem reports are off in Settings", info: { experimentalFeatures: ["problemReports"], problemReports: false }, demo: false },
  { when: "isDemo is set", info: on, demo: true },
]

const notice: SystemNotice = { kind: "recording_stopped", severity: "error", dismissible: false, cause: "disk full", openedAt: "2026-11-19T08:30:00Z" }
const OTHER_NOTICES_SEEN = Object.fromEntries(FEATURE_NOTICES.filter((entry) => entry.id !== "problem-reports").map((entry) => [seenKey(entry.id), "true"]))
const NOTICE_TITLE = "Report a problem from qui"

const facts: ProblemReportFacts = {
  brrbinUrl: BRRBIN_URL,
  qui: { version: "1.2.3", startedAt: "2026-11-19T08:00:00Z", os: "linux", arch: "amd64", appContainer: false, database: "sqlite", logLevel: "DEBUG", experimentalFeatures: ["problemReports"] },
  instances: [],
  notices: [],
  logs: { warnings: [], all: [] },
}

function serve(info: Info) {
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json(info)),
    http.put("*/api/client-settings", () => HttpResponse.json({})),
    http.get("*/api/problem-reports/facts", () => HttpResponse.json(facts)),
    http.get("*/api/problem-reports/sender", () => HttpResponse.json({ anonymous: true })),
    http.get("*/api/problem-reports", () => HttpResponse.json(sentReportList()))
  )
}

function receiveReports() {
  const reports: ProblemReportPayload[] = []
  server.use(http.post("*/api/problem-reports", async ({ request }) => {
    reports.push(JSON.parse((await request.formData()).get("report") as string))
    return HttpResponse.json({ id: "r1" }, { status: 201 })
  }))
  return reports
}

function newQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
}

function mount(node: ReactNode) {
  const queryClient = newQueryClient()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{node}</TooltipProvider>
    </QueryClientProvider>
  )
  return queryClient
}

function loadClientSettings(settings: Record<string, string> = OTHER_NOTICES_SEEN) {
  act(() => {
    applyServerSettings(settings)
    seedAndMarkReady(settings)
  })
}

const noticeBubble = () => screen.queryByRole("region", { name: NOTICE_TITLE })

interface EntryPoint {
  name: string
  node: ReactNode
  find: () => HTMLElement | null
  subject: ProblemReportSubject
}

const entryPoints: EntryPoint[] = [
  {
    name: "the sidebar footer icon",
    node: <SidebarProblemReportButton className="" expanded={false} />,
    find: () => screen.queryByRole("button", { name: "Report a problem" }),
    subject: { startedFrom: "menu" },
  },
  {
    name: "Report a problem in a menu",
    node: (
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <ProblemReportMenuItem />
        </DropdownMenuContent>
      </DropdownMenu>
    ),
    find: () => screen.queryByRole("menuitem", { name: "Report a problem" }),
    subject: { startedFrom: "menu" },
  },
  {
    name: "Report this on a System notice",
    node: <SystemNoticeDetail notice={notice} />,
    find: () => screen.queryByRole("button", { name: "Report this" }),
    subject: { startedFrom: "notice", notice },
  },
  {
    name: "the Feature notice",
    node: <SidebarProblemReportButton className="" expanded />,
    find: () => {
      const bubble = noticeBubble()
      return bubble && within(bubble).getByRole("button", { name: "Report a problem" })
    },
    subject: { startedFrom: "menu" },
  },
]

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.releasePointerCapture = () => {}
})

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  _resetFeatureNoticesForTests()
  _resetProblemReportDraftForTests()
})

afterEach(() => {
  act(() => closeProblemReport())
  scenario.isDemo = false
  scenario.wide = true
  scenario.sidebarHidden = false
})

describe("Problem report entry points", () => {
  it("discards selected browser history when another tab turns Incognito on and off", async () => {
    serve(on)
    loadClientSettings()
    const reports = receiveReports()
    const client = mount(<ProblemReportHost />)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      act(() => { client.setQueryData(authUserQueryKey, { username: "test" }) })
      await waitFor(() => expect(console.warn).not.toBe(warn))
      console.warn("A warning before Incognito")
      act(() => openProblemReport({ startedFrom: "menu", error: "Page failed" }))
      const dialog = within(await screen.findByRole("dialog"))
      const text = dialog.getByRole("textbox", { name: "Your report" })
      fireEvent.change(text, { target: { value: "Opening the dashboard" } })
      const recent = () => dialog.queryByRole("checkbox", { name: "Recent browser warnings and errors" })
      fireEvent.click(recent()!)
      expect(dialog.getByText(/A warning before Incognito/)).not.toBeNull()

      const key = "qui-incognito-mode"
      for (const newValue of ["true", "false"]) {
        act(() => {
          localStorage.setItem(key, newValue)
          window.dispatchEvent(new StorageEvent("storage", { key, newValue }))
        })
        expect(recent()).toBeNull()
      }

      expect(readProblemReportOpenState().recentErrors).toBeUndefined()
      const send = dialog.getByRole("button", { name: "Send" }) as HTMLButtonElement
      await waitFor(() => expect(send.disabled).toBe(false))
      fireEvent.click(send)
      await waitFor(() => expect(reports).toHaveLength(1))
      expect(reports[0].text).toBe("Opening the dashboard")
      expect(reports[0].browser.error).toBe("Page failed")
      expect(reports[0].browser).not.toHaveProperty("recentErrors")
    } finally {
      act(() => { client.setQueryData(authUserQueryKey, null) })
      await waitFor(() => expect(console.warn).toBe(warn))
      warn.mockRestore()
    }
  })

  it("keeps the warnings leading up to a layout failure until sign-out", async () => {
    serve(on)
    loadClientSettings()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const client = newQueryClient()
    client.setQueryData(authUserQueryKey, { username: "test" })
    const wrap = (node: ReactNode) => (
      <QueryClientProvider client={client}>
        <TooltipProvider><ProblemReportHost>{node}</ProblemReportHost></TooltipProvider>
      </QueryClientProvider>
    )
    const view = render(wrap(<main />))
    try {
      await waitFor(() => expect(console.warn).not.toBe(warn))
      console.warn("Navigation slow")
      view.rerender(wrap(<RouteError error={new Error("Navigation failed")} reset={() => {}} />))
      fireEvent.click(await screen.findByRole("button", { name: "Report a problem…" }))

      const dialog = within(await screen.findByRole("dialog"))
      expect(dialog.getByText(/Navigation failed/)).not.toBeNull()
      fireEvent.click(dialog.getByRole("checkbox", { name: "Recent browser warnings and errors" }))
      expect(dialog.getByText(/Navigation slow/)).not.toBeNull()
      act(() => { client.setQueryData(authUserQueryKey, null) })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(recentBrowserErrors()).toEqual([])
      expect(readProblemReportOpenState().open).toBe(false)
    } finally {
      view.unmount()
      warn.mockRestore()
    }
  })

  it.each([true, false])("shows the page error and sends it only when included (wide: %s)", async (wide) => {
    scenario.wide = wide
    serve(on)
    loadClientSettings()
    const reports = receiveReports()
    const error = new Error("Minified React error #185")
    error.stack = error.message + "\n    at refresh (https://qui.example.invalid/qui/assets/dashboard.js?private=hidden:12:34)"
    mount(<><RouteError error={error} reset={() => {}} /><ProblemReportDialogRoot /></>)
    fireEvent.click(await screen.findByRole("button", { name: "Report a problem…" }))

    const dialog = within(await screen.findByRole("dialog"))
    const include = await dialog.findByRole("checkbox", { name: "Browser error" })
    expect(include.getAttribute("aria-checked")).toBe("true")
    expect(dialog.getByText(/Minified React error #185/).textContent).toContain("dashboard.js:12:34")
    expect(dialog.queryByText(/qui\.example\.invalid|private=hidden/)).toBeNull()
    const text = dialog.getByRole("textbox", { name: "Your report" }) as HTMLTextAreaElement
    expect(text.value).toBe("")
    fireEvent.change(text, { target: { value: "Opening the dashboard" } })
    if (!wide) fireEvent.click(include)
    const send = dialog.getByRole("button", { name: "Send" }) as HTMLButtonElement
    await waitFor(() => expect(send.disabled).toBe(false))
    fireEvent.click(send)

    await waitFor(() => expect(reports).toHaveLength(1))
    expect(reports[0].text).toBe("Opening the dashboard")
    expect(reports[0].startedFrom).toBe("menu")
    if (wide) expect(reports[0].browser.error).toContain("Minified React error #185")
    else expect(reports[0].browser).not.toHaveProperty("error")
  })

  describe.each(entryPoints)("$name", ({ node, find, subject }) => {
    it("opens the dialog with its starting point", async () => {
      serve(on)
      loadClientSettings()
      mount(node)

      await waitFor(() => expect(find()).not.toBeNull())
      fireEvent.click(find()!)

      expect(readProblemReportOpenState()).toMatchObject({ open: true, subject })
    })

    it.each(offStates)("is hidden when $when", async ({ info, demo }) => {
      scenario.isDemo = demo
      serve(info)
      loadClientSettings()
      const queryClient = mount(node)

      if (!demo) await waitFor(() => expect(queryClient.getQueryState(["application-info"])?.status).toBe("success"))
      expect(find()).toBeNull()
    })
  })
})

describe("Report a problem in a menu", () => {
  const menu = entryPoints[1]

  it("starts loading the facts on a hover, before the pick", async () => {
    serve(on)
    loadClientSettings()
    const queryClient = mount(menu.node)

    const item = await screen.findByRole("menuitem", { name: "Report a problem" })
    expect(queryClient.getQueryState(["problem-reports", "facts", "menu", null])).toBeUndefined()
    fireEvent.pointerEnter(item)

    await waitFor(() => expect(queryClient.getQueryState(["problem-reports", "facts", "menu", null])?.status).toBe("success"))
  })
})

describe("useProblemReportsAvailable", () => {
  it("only keeps errors while reporting is available, settings have loaded and incognito mode is off", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const capture = renderHook((available: boolean) => useBrowserErrors(available, clearRecentReportErrors), { initialProps: true })
    try {
      console.warn("Before settings")
      loadClientSettings({ "qui-incognito-mode": "true" })
      console.warn("In incognito mode")
      loadClientSettings({ "qui-incognito-mode": "false" })
      console.warn("Visible")
      expect(recentBrowserErrors()).toMatchObject([{ message: "Visible" }])

      loadClientSettings({ "qui-incognito-mode": "true" })
      expect(recentBrowserErrors()).toEqual([])
      loadClientSettings({ "qui-incognito-mode": "false" })
      console.warn("Visible again")
      openProblemReport()
      expect(readProblemReportOpenState().recentErrors).toMatchObject([{ message: "Visible again" }])
      capture.rerender(false)
      console.warn("Reporting disabled")
      capture.rerender(true)
      expect(recentBrowserErrors()).toEqual([])
      expect(readProblemReportOpenState().recentErrors).toBeUndefined()
    } finally {
      capture.unmount()
      warn.mockRestore()
    }
  })

  function availability() {
    const queryClient = newQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    return { queryClient, ...renderHook(() => useProblemReportsAvailable(), { wrapper }) }
  }

  it("answers on when the Experimental feature and the Settings switch are on", async () => {
    serve(on)
    const { result } = availability()

    await waitFor(() => expect(result.current).toBe(true))
  })

  it.each(offStates)("answers off when $when", async ({ info, demo }) => {
    scenario.isDemo = demo
    serve(info)
    const { queryClient, result } = availability()

    if (!demo) await waitFor(() => expect(queryClient.getQueryState(["application-info"])?.status).toBe("success"))
    expect(result.current).toBe(false)
  })
})

describe("The Feature notice", () => {
  it.each([
    { when: "the sidebar shows icons only", expanded: false, wide: true, sidebarHidden: false },
    { when: "the screen is narrower than 1024 px", expanded: true, wide: false, sidebarHidden: false },
    { when: "the sidebar is hidden", expanded: true, wide: true, sidebarHidden: true },
  ])("does not show when $when", async ({ expanded, wide, sidebarHidden }) => {
    scenario.wide = wide
    scenario.sidebarHidden = sidebarHidden
    serve(on)
    loadClientSettings()
    mount(<SidebarProblemReportButton className="" expanded={expanded} />)

    await screen.findByRole("button", { name: "Report a problem" })
    expect(noticeBubble()).toBeNull()
  })

  it("goes away for good when the user opens the dialog from another entry point", async () => {
    serve(on)
    loadClientSettings()
    mount(<SidebarProblemReportButton className="" expanded />)
    await waitFor(() => expect(noticeBubble()).not.toBeNull())

    act(() => openProblemReport({ startedFrom: "notice", notice }))
    act(() => closeProblemReport())

    expect(noticeBubble()).toBeNull()
    expect(readRaw(seenKey("problem-reports"))).toBe("true")
  })

  it("goes away for good when the user picks Got it", async () => {
    serve(on)
    loadClientSettings()
    mount(<SidebarProblemReportButton className="" expanded />)

    fireEvent.click(within(await screen.findByRole("region", { name: NOTICE_TITLE })).getByRole("button", { name: "Got it" }))

    expect(noticeBubble()).toBeNull()
    expect(readRaw(seenKey("problem-reports"))).toBe("true")
  })

  it("returns keyboard focus to the Report a problem button after Got it", async () => {
    serve(on)
    loadClientSettings()
    mount(<SidebarProblemReportButton className="" expanded />)

    const gotIt = within(await screen.findByRole("region", { name: NOTICE_TITLE })).getByRole("button", { name: "Got it" })
    gotIt.focus()
    fireEvent.click(gotIt)

    expect(noticeBubble()).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Report a problem" }))
  })

  it("reads as in use after the first successful Send, and not after a Send that failed", async () => {
    const answers = [
      HttpResponse.json({ error: "brrbin_unavailable" }, { status: 503 }),
    ]
    const reports: ProblemReportPayload[] = []
    serve(on)
    server.use(http.post("*/api/problem-reports", async ({ request }) => {
      const report = JSON.parse((await request.formData()).get("report") as string) as ProblemReportPayload
      reports.push(report)
      return answers[reports.length - 1] ?? HttpResponse.json(
        { id: "r1", submissionId: report.submissionId, title: "t", sentAt: "2026-11-19T09:00:00Z", status: "received", text: report.text },
        { status: 201 }
      )
    }))
    loadClientSettings()
    mount(<ProblemReportDialogRoot />)
    const inUse = () => FEATURE_NOTICES.find((entry) => entry.id === "problem-reports")!.isInUse()

    act(() => openProblemReport())
    fireEvent.change(await screen.findByRole("textbox", { name: "Your report" }), { target: { value: "The list stays empty" } })
    await waitFor(() => expect((screen.getByRole("button", { name: /^Send/ }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await waitFor(() => expect(reports).toHaveLength(1))
    await waitFor(() => expect((screen.getByRole("button", { name: /^Send/ }) as HTMLButtonElement).disabled).toBe(false))
    expect(inUse()).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    expect(reports).toHaveLength(2)
    expect(inUse()).toBe(true)
    expect(hasSentProblemReport()).toBe(true)
  })
})
