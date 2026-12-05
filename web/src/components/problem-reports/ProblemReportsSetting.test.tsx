/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { seenKey } from "@/components/feature-notice/due-notice"
import { _resetProblemReportDraftForTests, startProblemReportDraftSend, updateProblemReportDraft } from "@/components/problem-reports/draft"
import { closeProblemReport } from "@/components/problem-reports/open"
import { ProblemReportDialogRoot } from "@/components/problem-reports/ProblemReportDialog"
import { ProblemReportsSetting } from "@/components/problem-reports/ProblemReportsSetting"
import { STORED_SENT_REPORTS_KEY } from "@/components/problem-reports/sent-reports"
import { SidebarProblemReportButton } from "@/components/problem-reports/SidebarProblemReportButton"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { sentReportList } from "@/test/brrbin"
import { server } from "@/test/msw/server"
import type { ApplicationInfo, ListedProblemReport, ProblemReportSender } from "@/types"

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: toastError } }))

const report = (id: string): ListedProblemReport => ({
  id,
  title: `Report ${id}`,
  sentAt: "2026-11-19T09:00:00Z",
  status: "received",
  statusChangedAt: "2026-11-19T09:00:00Z",
})
const octocat: ProblemReportSender = { anonymous: false, provider: "github", name: "octocat" }

interface Served {
  saves: unknown[]
  requests: string[]
}

function serve({ on, reports = [], sender = { anonymous: true }, save }: {
  on: boolean
  reports?: ListedProblemReport[]
  sender?: ProblemReportSender
  save?: () => Promise<Response>
}): Served {
  const served: Served = { saves: [], requests: [] }
  let info: Pick<ApplicationInfo, "experimentalFeatures" | "problemReports"> = { experimentalFeatures: ["problemReports"], problemReports: on }
  server.use(
    http.all("*/api/problem-reports*", ({ request }) => {
      served.requests.push(`${request.method} ${new URL(request.url).pathname}`)
      return undefined
    }),
    http.get("*/api/application/info", () => HttpResponse.json(info)),
    http.put("*/api/client-settings", () => HttpResponse.json({})),
    http.get("*/api/problem-reports", () => HttpResponse.json(sentReportList(reports))),
    http.get("*/api/problem-reports/sender", () => HttpResponse.json(sender)),
    http.delete("*/api/problem-reports/sign-in", () => new HttpResponse(null, { status: 204 })),
    http.put("*/api/problem-reports/enabled", async ({ request }) => {
      const body = await request.json() as { enabled: boolean }
      served.saves.push(body)
      const answer = save ? await save() : HttpResponse.json(body)
      if (answer.ok) info = { ...info, problemReports: body.enabled }
      return answer
    })
  )
  return served
}

function mount(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{node}</TooltipProvider>
    </QueryClientProvider>
  )
  return queryClient
}

const reportsSwitch = () => screen.getByRole("switch", { name: "Problem reports" })

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  _resetProblemReportDraftForTests()
  toastError.mockReset()
  const settings = { [seenKey("problem-reports")]: "true" }
  act(() => {
    applyServerSettings(settings)
    seedAndMarkReady(settings)
  })
})

afterEach(() => {
  act(() => closeProblemReport())
})

describe("The Problem reports switch in Settings", () => {
  it("hides every entry point at once, and reads Sent reports only after qui saved the switch", async () => {
    let answer = () => {}
    const answered = new Promise<void>((resolve) => { answer = resolve })
    const served = serve({ on: true, save: async () => { await answered; return HttpResponse.json({ enabled: false }) } })
    mount(<><ProblemReportsSetting /><SidebarProblemReportButton className="" expanded={false} /></>)
    await screen.findByRole("button", { name: "Report a problem" })

    fireEvent.click(await screen.findByRole("switch", { name: "Problem reports" }))

    await waitFor(() => expect(screen.queryByRole("button", { name: "Report a problem" })).toBeNull())
    expect(reportsSwitch().getAttribute("aria-checked")).toBe("false")
    expect(reportsSwitch().getAttribute("aria-busy")).toBe("true")
    expect(served.requests).toEqual(["PUT /api/problem-reports/enabled"])
    answer()
    await waitFor(() => expect(reportsSwitch().getAttribute("aria-busy")).toBeNull())
    await waitFor(() => expect(served.requests).toContain("GET /api/problem-reports"))
  })

  it("shows every entry point again when turned back on", async () => {
    const served = serve({ on: false })
    mount(<><ProblemReportsSetting /><SidebarProblemReportButton className="" expanded={false} /></>)
    await screen.findByRole("switch", { name: "Problem reports" })
    expect(screen.queryByRole("button", { name: "Report a problem" })).toBeNull()

    fireEvent.click(reportsSwitch())

    await screen.findByRole("button", { name: "Report a problem" })
    expect(served.saves).toEqual([{ enabled: true }])
  })

  it("flips back and says why when the save fails", async () => {
    serve({ on: true, save: async () => HttpResponse.json({ error: "database is locked" }, { status: 500 }) })
    mount(<ProblemReportsSetting />)
    await screen.findByRole("switch", { name: "Problem reports" })
    server.use(http.get("*/api/application/info", () => new Promise<Response>(() => {})))

    fireEvent.click(reportsSwitch())

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not save the Problem reports switch: database is locked"))
    expect(reportsSwitch().getAttribute("aria-checked")).toBe("true")
  })

  it("shows the entry points only after qui saved the switch on", async () => {
    let answer = () => {}
    const answered = new Promise<void>((resolve) => { answer = resolve })
    serve({ on: false, save: async () => { await answered; return HttpResponse.json({ enabled: true }) } })
    mount(<><ProblemReportsSetting /><SidebarProblemReportButton className="" expanded={false} /></>)

    fireEvent.click(await screen.findByRole("switch", { name: "Problem reports" }))

    await waitFor(() => expect(reportsSwitch().getAttribute("aria-busy")).toBe("true"))
    expect(reportsSwitch().getAttribute("aria-checked")).toBe("true")
    expect(screen.queryByRole("button", { name: "Report a problem" })).toBeNull()
    answer()
    await screen.findByRole("button", { name: "Report a problem" })
  })

  it("reads Sent reports again on turning reports off, also when the list was read moments ago", async () => {
    serve({ on: true, reports: [report("r1")] })
    const queryClient = mount(<ProblemReportsSetting />)
    queryClient.setQueryDefaults(STORED_SENT_REPORTS_KEY, { staleTime: 5_000 })
    queryClient.setQueryData(STORED_SENT_REPORTS_KEY, sentReportList([]))

    fireEvent.click(await screen.findByRole("switch", { name: "Problem reports" }))

    await screen.findByRole("button", { name: "Sent reports (1)" })
  })

  it("says when it could not read Sent reports or the sign-in, and reads them again on Try again", async () => {
    serve({ on: false, reports: [report("r1")], sender: octocat })
    let failing = true
    server.use(
      http.get("*/api/problem-reports", () => failing ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : undefined),
      http.get("*/api/problem-reports/sender", () => failing ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : undefined)
    )
    mount(<ProblemReportsSetting />)

    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("database is locked")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))

    await screen.findByRole("button", { name: "Sent reports (1)" })
    await screen.findByRole("button", { name: "Sign out" })
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("shows only the switch while reports are on, and reads no report data", async () => {
    const served = serve({ on: true, reports: [report("r1")], sender: octocat })
    const queryClient = mount(<ProblemReportsSetting />)
    await screen.findByRole("switch", { name: "Problem reports" })
    await waitFor(() => expect(queryClient.getQueryState(["application-info"])?.status).toBe("success"))

    expect(screen.queryByRole("button")).toBeNull()
    expect(served.requests).toEqual([])
  })

  it.each([
    { when: "nothing is left to manage", reports: [], sender: { anonymous: true }, draft: false, buttons: [] },
    { when: "2 reports were sent", reports: [report("r1"), report("r2")], sender: { anonymous: true }, draft: false, buttons: ["Sent reports (2)"] },
    { when: "only a Not sent draft is left", reports: [], sender: { anonymous: true }, draft: true, buttons: ["Sent reports (1)"] },
    { when: "a sign-in is left", reports: [], sender: octocat, draft: false, buttons: ["Sign out"] },
  ])("while reports are off, shows $buttons when $when", async ({ reports, sender, draft, buttons }) => {
    if (draft) {
      updateProblemReportDraft({ text: "Torrents vanish" })
      startProblemReportDraftSend(() => "11111111-1111-4111-8111-111111111111", "menu")
    }
    serve({ on: false, reports, sender: sender as ProblemReportSender })
    mount(<ProblemReportsSetting />)
    await screen.findByRole("switch", { name: "Problem reports" })

    if (buttons.length > 0) await screen.findByRole("button", { name: buttons[0] })
    else await waitFor(() => expect(screen.getByText("qui shows no way to report a problem and sends no reports.")).toBeTruthy())
    expect(screen.queryAllByRole("button").map((button) => button.textContent)).toEqual(buttons)
  })

  it("signs out without turning reports on", async () => {
    const served = serve({ on: false, sender: octocat })
    mount(<ProblemReportsSetting />)

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }))

    await waitFor(() => expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull())
    expect(served.requests).toContain("DELETE /api/problem-reports/sign-in")
    expect(served.saves).toEqual([])
  })

  it("opens Sent reports with no way to write a report while reports are off", async () => {
    const served = serve({ on: false, reports: [report("r1"), report("r2")] })
    mount(<><ProblemReportsSetting /><ProblemReportDialogRoot /></>)

    fireEvent.click(await screen.findByRole("button", { name: "Sent reports (2)" }))

    const dialog = await screen.findByRole("dialog", { name: "Sent reports" })
    await within(dialog).findByText("Report r1")
    expect(dialog.textContent).not.toContain("No sent reports.")
    expect(dialog.textContent).toContain("Problem reports are off, so qui shows the last statuses it saved.")
    expect(screen.queryByRole("button", { name: "Back to report" })).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(served.requests.filter((request) => !["GET /api/problem-reports", "GET /api/problem-reports/sender"].includes(request))).toEqual([])
  })

  it("counts Sent reports from the stored statuses, so opening Settings asks brrbin nothing", async () => {
    serve({ on: false, reports: [report("r1")] })
    const reads: string[] = []
    server.use(http.get("*/api/problem-reports", ({ request }) => {
      reads.push(new URL(request.url).search)
      return undefined
    }))
    mount(<ProblemReportsSetting />)

    await screen.findByRole("button", { name: "Sent reports (1)" })
    expect(reads).toEqual(["?stored=true"])
  })

  it("does not say No sent reports while Sent reports is still loading", async () => {
    serve({ on: false, reports: [report("r1")] })
    mount(<><ProblemReportsSetting /><ProblemReportDialogRoot /></>)
    fireEvent.click(await screen.findByRole("button", { name: "Sent reports (1)" }))
    server.use(http.get("*/api/problem-reports", () => new Promise<Response>(() => {})))

    const dialog = await screen.findByRole("dialog", { name: "Sent reports" })

    expect(dialog.textContent).not.toContain("No sent reports.")
  })

  it("counts one report fewer after a Delete in Sent reports", async () => {
    const reports = [report("r1"), report("r2")]
    serve({ on: false, reports })
    server.use(http.delete("*/api/problem-reports/:id", ({ params }) => {
      reports.splice(reports.findIndex((row) => row.id === params.id), 1)
      return new HttpResponse(null, { status: 204 })
    }))
    mount(<><ProblemReportsSetting /><ProblemReportDialogRoot /></>)
    fireEvent.click(await screen.findByRole("button", { name: "Sent reports (2)" }))
    const dialog = await screen.findByRole("dialog", { name: "Sent reports" })
    await within(dialog).findByText("Report r1")

    fireEvent.click(within(dialog).getAllByRole("button", { name: "Delete report" })[0])

    await waitFor(() => expect(within(dialog).queryAllByRole("button", { name: "Delete report" })).toHaveLength(1))
    act(() => closeProblemReport())
    await screen.findByRole("button", { name: "Sent reports (1)" })
  })

  it("says when a fresh read of Sent reports fails while the last one is on screen", async () => {
    serve({ on: false, reports: [report("r1")] })
    const queryClient = mount(<ProblemReportsSetting />)
    await screen.findByRole("button", { name: "Sent reports (1)" })
    server.use(http.get("*/api/problem-reports", () => HttpResponse.json({ error: "database is locked" }, { status: 500 })))

    await act(() => queryClient.invalidateQueries({ queryKey: STORED_SENT_REPORTS_KEY }))

    expect((await screen.findByRole("alert")).textContent).toContain("database is locked")
  })

  it("is not in Settings while the Experimental feature is off", async () => {
    server.use(http.get("*/api/application/info", () => HttpResponse.json({ experimentalFeatures: [], problemReports: true })))
    const queryClient = mount(<ProblemReportsSetting />)

    await waitFor(() => expect(queryClient.getQueryState(["application-info"])?.status).toBe("success"))
    expect(screen.queryByRole("switch")).toBeNull()
  })
})
