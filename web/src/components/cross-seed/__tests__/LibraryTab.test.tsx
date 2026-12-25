/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const defaultSearchSettings = vi.hoisted(() => ({
  instanceIds: [1],
  categories: [] as string[],
  tags: [] as string[],
  excludeCategories: [] as string[],
  excludeTags: [] as string[],
  indexerIds: [] as number[],
  gazelleSites: [] as string[],
  intervalSeconds: 60,
  cooldownMinutes: 720,
  maxAddedAgeDays: 0,
  skipIndividualEpisodes: false,
  scheduleEnabled: false,
  scheduleIntervalHours: 24,
  scheduleMaxSearches: 400,
  scheduleMaxAgeDays: 14,
}))

const mocks = vi.hoisted(() => ({
  settings: {
    seededSearchTags: ["cross-seed"],
    skipAutoResumeSeededSearch: false,
    gazelleEnabled: false,
    orpheusApiKey: "",
    redactedApiKey: "",
    seasonPackAutomationEnabled: false,
  },
  searchSettings: { ...defaultSearchSettings },
  searchStatus: { running: false } as Record<string, unknown>,
  instances: [] as { id: number; name: string; isActive: boolean }[],
  notices: [] as Record<string, unknown>[],
  getCategories: vi.fn(),
  indexers: [] as { id: number; indexer_id: string; name: string; base_url: string; enabled: boolean }[],
  gazelleSites: [] as { site: string; name: string; shortName: string; indexerId: number; active: boolean; replacedIndexerIds: number[] }[],
  gazelleSitesResponse: null as (() => Promise<never>) | null,
  patchSearch: vi.fn(),
  patchSettings: vi.fn(),
  startRun: vi.fn(),
  runScheduleNow: vi.fn(),
  getSearchSettings: vi.fn(() => Promise.resolve(mocks.searchSettings)),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts && "time" in opts) return `${key}:${String(opts.time)}`
      if (opts && "remaining" in opts) return `${key}:${String(opts.remaining)}@${String(opts.interval ?? opts.seconds)}`
      if (opts && "message" in opts) return `${key}:${String(opts.message)}`
      if (opts && "limit" in opts) return `${key}:${String(opts.limit)}/${String(opts.count)}`
      if (opts && "filters" in opts) return `${key}:${String(opts.filters)}`
      if (opts && "list" in opts) return `${key}:${String(opts.list)}`
      if (opts && "crossSeed" in opts) return `${key}:${String(opts.source)}->${String(opts.crossSeed)}`
      if (opts && "sites" in opts) return `${key}:${String(opts.sites)}`
      if (opts && "asked" in opts) return `${key}:${String(opts.name)} ${String(opts.asked)}/${String(opts.matched)}/${String(opts.failed)}`
      if (opts && "counts" in opts) return `${key}:${String(opts.counts)} +${String(opts.notAsked)} (${String(opts.reasons)})`
      if (opts && "reason" in opts) return `${key}:${String(opts.count)} ${String(opts.reason)}`
      if (opts && "cause" in opts) return `${key}:${String(opts.instance)} ${String(opts.cause)}`
      if (opts && "instances" in opts) return `${key}:${String(opts.instances)}`
      if (opts && "instance" in opts) return `${key}:${String(opts.instance)}`
      if (opts && "searched" in opts) return `${key}:${String(opts.searched)}/${String(opts.count)}`
      if (opts && "name" in opts) return `${key}:${String(opts.name)}`
      if (opts && "item" in opts) return `${key}:${String(opts.item)}`
      if (opts && "note" in opts) return `${key}:${String(opts.note)} ${String(opts.progress)}`
      return key
    },
  }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/run-history/LibraryRunHistory", () => ({
  LibraryRunHistory: ({ instances }: { instances: { name: string }[] }) => <p>{`library-runs:${instances.map(({ name }) => name).join()}`}</p>,
}))
const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognitoState.on ? on : off }
})
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatDate: (date: Date) => date.toISOString() }),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  APIError: (await importOriginal<typeof import("@/lib/api")>()).APIError,
  api: {
    getCrossSeedSearchSettings: mocks.getSearchSettings,
    getInstances: () => Promise.resolve(mocks.instances),
    listTorznabIndexers: () => Promise.resolve(mocks.indexers),
    getCrossSeedGazelleSites: () => mocks.gazelleSitesResponse?.() ?? Promise.resolve(mocks.gazelleSites),
    getCrossSeedSearchStatus: () => Promise.resolve(mocks.searchStatus),
    getCategories: mocks.getCategories,
    getSystemNotices: () => Promise.resolve(mocks.notices),
    getTags: () => Promise.resolve([]),
    patchCrossSeedSearchSettings: mocks.patchSearch,
    patchCrossSeedSettings: mocks.patchSettings,
    startCrossSeedSearchRun: mocks.startRun,
    runCrossSeedSearchScheduleNow: mocks.runScheduleNow,
  },
}))

import { APIError } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { planted, plantedValuesIn } from "@/test/planted"
import type { CrossSeedAutomationSettings } from "@/types"
import { toast } from "sonner"
import { LibraryTab } from "../LibraryTab"

const movies = { id: 1, name: "Movies", isActive: true }
const tv = { id: 2, name: "TV", isActive: true }
const disabledTv = { ...tv, isActive: false }

beforeEach(() => {
  mocks.instances = [movies]
  mocks.notices = []
  mocks.getCategories.mockResolvedValue({})
})

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  incognitoState.on = false
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  Object.assign(mocks.settings, { gazelleEnabled: false, orpheusApiKey: "", redactedApiKey: "" })
  mocks.searchSettings = { ...defaultSearchSettings }
  mocks.searchStatus = { running: false }
  mocks.indexers = []
  mocks.gazelleSites = []
  mocks.gazelleSitesResponse = null
})

const redSite = { site: "redacted.sh", name: "Redacted (API)", shortName: "Redacted", indexerId: -1001 }
const opsSite = { site: "orpheus.network", name: "Orpheus (API)", shortName: "Orpheus", indexerId: -1002 }

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <LibraryTab settings={mocks.settings as unknown as CrossSeedAutomationSettings} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

describe("LibraryTab recent runs", () => {
  it("shows the run history of every instance, whatever the picker selects", async () => {
    mocks.instances = [movies, tv]
    renderTab()

    expect(await screen.findByText("library-runs:Movies,TV")).toBeTruthy()
  })
})

describe("LibraryTab save", () => {
  it("sends the search settings and only the library fields of the cross-seed settings", async () => {
    mocks.patchSearch.mockResolvedValue({ ...mocks.searchSettings, cooldownMinutes: 900 })
    mocks.patchSettings.mockResolvedValue({ ...mocks.settings, skipAutoResumeSeededSearch: true })
    renderTab()

    await findSave()
    openAdvanced()
    const cooldown = await screen.findByLabelText("scan.cooldownLabel")
    fireEvent.change(cooldown, { target: { value: "900" } })
    fireEvent.click(screen.getByRole("switch", { name: "sourceCard.autoResume" }))
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch).toHaveBeenCalledWith({ ...defaultSearchSettings, cooldownMinutes: 900 })
    expect(mocks.patchSettings).toHaveBeenCalledWith({
      seededSearchTags: ["cross-seed"],
      skipAutoResumeSeededSearch: true,
    })
    expect(mocks.patchSettings.mock.invocationCallOrder[0]).toBeLessThan(mocks.patchSearch.mock.invocationCallOrder[0])
  })

  it("refetches the search settings when one of the two saves fails", async () => {
    mocks.patchSearch.mockRejectedValue(new Error("boom"))
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    renderTab()
    await waitFor(() => expect(mocks.getSearchSettings).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.getSearchSettings).toHaveBeenCalledTimes(2))
  })

  it("associates the tags label with the picker trigger", async () => {
    renderTab()
    const trigger = await screen.findByLabelText("sourceCard.crossSeedTags")
    expect(trigger.getAttribute("role")).toBe("combobox")
  })

  it("rejects a cooldown under the minimum before it sends anything", async () => {
    renderTab()
    await findSave()
    openAdvanced()
    const cooldown = await screen.findByLabelText("scan.cooldownLabel")
    fireEvent.change(cooldown, { target: { value: "10" } })
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    expect(screen.getByText("validation.minCooldown")).toBeTruthy()
    expect(mocks.patchSearch).not.toHaveBeenCalled()
    expect(mocks.patchSettings).not.toHaveBeenCalled()
  })

  it("runs a stale pick of the OPS/RED Torznab indexers as a pick of the OPS/RED sites", async () => {
    Object.assign(mocks.settings, { gazelleEnabled: true, orpheusApiKey: "ops", redactedApiKey: "red" })
    mocks.indexers = [
      { id: 1, indexer_id: "orpheus", name: "OPS", base_url: "https://orpheus.example.invalid", enabled: true },
      { id: 2, indexer_id: "redacted", name: "RED", base_url: "https://redacted.example.invalid", enabled: true },
      { id: 3, indexer_id: "other", name: "Other", base_url: "https://other.example.invalid", enabled: true },
    ]
    mocks.gazelleSites = [
      { ...redSite, active: true, replacedIndexerIds: [2] },
      { ...opsSite, active: true, replacedIndexerIds: [1] },
    ]
    mocks.searchSettings.indexerIds = [1, 2]
    mocks.startRun.mockResolvedValue({ id: 1 })
    renderTab()

    expect(await screen.findByText(redSite.name)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "scan.startRun" }))

    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
    expect(mocks.startRun.mock.calls[0][0]).toMatchObject({ indexerIds: [], gazelleSites: [redSite.site, opsSite.site] })
  })

  it("hides the Torznab indexer only of the site that has a key", async () => {
    Object.assign(mocks.settings, { gazelleEnabled: true, redactedApiKey: "red" })
    mocks.indexers = [
      { id: 1, indexer_id: "orpheus", name: "OPS", base_url: "https://orpheus.example.invalid", enabled: true },
      { id: 2, indexer_id: "redacted", name: "RED", base_url: "https://redacted.example.invalid", enabled: true },
    ]
    mocks.gazelleSites = [
      { ...redSite, active: true, replacedIndexerIds: [2] },
      { ...opsSite, active: false, replacedIndexerIds: [] },
    ]
    mocks.searchSettings.indexerIds = [1, 2]
    mocks.startRun.mockResolvedValue({ id: 1 })
    renderTab()

    await waitFor(() => expect(screen.getByRole("button", { name: "scan.startRun" })).toBeTruthy())
    await waitFor(() => expect(screen.queryByText("scan.indexers.helpAllEnabledNonOpsRedQueried")).toBeNull())
    fireEvent.click(screen.getByRole("button", { name: "scan.startRun" }))

    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
    expect(mocks.startRun.mock.calls[0][0]).toMatchObject({ indexerIds: [1] })
  })

  it.each([
    ["has not loaded", () => new Promise<never>(() => {})],
    ["failed to load", () => Promise.reject(new Error("sites down"))],
  ])("locks the picker while the list of RED/OPS sites %s", async (_, response) => {
    Object.assign(mocks.settings, { gazelleEnabled: true, redactedApiKey: "red" })
    mocks.indexers = [enabledIndexer]
    mocks.gazelleSitesResponse = response
    mocks.searchSettings.gazelleSites = [redSite.site]
    renderTab()

    const picker = (await screen.findByText("scan.indexers.placeholderAllEnabled")).closest("button")
    expect(picker?.hasAttribute("disabled")).toBe(true)
  })

  it("lists the RED/OPS sites in the picker and runs a saved RED-only pick with no Torznab indexer", async () => {
    Object.assign(mocks.settings, { gazelleEnabled: true, orpheusApiKey: "ops", redactedApiKey: "red" })
    mocks.indexers = [enabledIndexer]
    mocks.gazelleSites = [
      { ...redSite, active: true, replacedIndexerIds: [] },
      { ...opsSite, active: true, replacedIndexerIds: [] },
    ]
    mocks.searchSettings.gazelleSites = [redSite.site]
    mocks.startRun.mockResolvedValue({ id: 1 })
    renderTab()

    expect(await screen.findByText("scan.indexers.helpSelectedQueried")).toBeTruthy()
    expect(screen.getByText(redSite.name)).toBeTruthy()
    expect(screen.getByText("overview.seededSearch.pickedDescription")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "scan.startRun" }))

    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
    expect(mocks.startRun.mock.calls[0][0]).toMatchObject({ indexerIds: [], gazelleSites: [redSite.site] })
  })

  it("shows no unsaved change once a pick of RED and OPS saves, though the server answers with the sites sorted", async () => {
    Object.assign(mocks.settings, { gazelleEnabled: true, orpheusApiKey: "ops", redactedApiKey: "red" })
    mocks.indexers = [enabledIndexer]
    mocks.gazelleSites = [
      { ...redSite, active: true, replacedIndexerIds: [] },
      { ...opsSite, active: true, replacedIndexerIds: [] },
    ]
    mocks.patchSearch.mockResolvedValue({ ...mocks.searchSettings, gazelleSites: [opsSite.site, redSite.site] })
    Element.prototype.scrollIntoView = vi.fn()
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    renderTab()

    await waitFor(() => expect(screen.getByText("scan.indexers.placeholderAllEnabled").closest("button")?.hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByText("scan.indexers.placeholderAllEnabled"))
    fireEvent.click(await screen.findByText(redSite.name))
    fireEvent.click(await screen.findByText(opsSite.name))
    expect(screen.getByText("form.unsaved")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch.mock.calls[0][0]).toMatchObject({ gazelleSites: [redSite.site, opsSite.site] })
    await waitFor(() => expect(screen.queryByText("form.unsaved")).toBeNull())
  })
})

describe("LibraryTab RED/OPS-only pick", () => {
  it("blocks Start when no picked RED/OPS site has a key", async () => {
    Object.assign(mocks.settings, { gazelleEnabled: true, orpheusApiKey: "ops" })
    mocks.indexers = [enabledIndexer]
    mocks.gazelleSites = [
      { ...redSite, active: false, replacedIndexerIds: [] },
      { ...opsSite, active: true, replacedIndexerIds: [] },
    ]
    mocks.searchSettings.gazelleSites = [redSite.site]
    renderTab()

    await waitFor(() => expect(screen.getByRole("button", { name: "scan.startRun" }).hasAttribute("disabled")).toBe(true))
  })

  it("asks a Torznab pick for at least 60 seconds between torrents", async () => {
    Object.assign(mocks.settings, { gazelleEnabled: true, redactedApiKey: "red" })
    mocks.indexers = [enabledIndexer]
    mocks.gazelleSites = [{ ...redSite, active: true, replacedIndexerIds: [] }]
    mocks.searchSettings = { ...defaultSearchSettings, indexerIds: [enabledIndexer.id], intervalSeconds: 10 }
    renderTab()

    const save = await findSave()
    openAdvanced()
    expect(inputValue("scan.intervalLabel")).toBe("10")
    fireEvent.click(save)
    expect(screen.getByText("validation.minIntervalSeconds")).toBeTruthy()
    expect(mocks.patchSearch).not.toHaveBeenCalled()
  })
})

describe("LibraryTab interval of a RED/OPS-only pick", () => {
  const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView")
  beforeEach(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  })
  afterEach(() => {
    if (scrollIntoView) Object.defineProperty(Element.prototype, "scrollIntoView", scrollIntoView)
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView")
  })

  function pickRedOnly() {
    Object.assign(mocks.settings, { gazelleEnabled: true, redactedApiKey: "red" })
    mocks.indexers = [enabledIndexer]
    mocks.gazelleSites = [{ ...redSite, active: true, replacedIndexerIds: [] }]
    mocks.searchSettings = { ...defaultSearchSettings, gazelleSites: [redSite.site], intervalSeconds: 10 }
  }

  it("hides the interval and its presets, and shows the saved value again when a Torznab indexer is picked", async () => {
    pickRedOnly()
    renderTab()

    const picker = (await screen.findByText(redSite.name)).closest("button")
    if (!picker) throw new Error("no site picker")
    openAdvanced()
    expect(screen.queryByLabelText("scan.intervalLabel")).toBeNull()
    expect(screen.queryByRole("button", { name: "60s" })).toBeNull()

    fireEvent.click(picker)
    fireEvent.click(await screen.findByRole("option", { name: enabledIndexer.name }))

    expect(inputValue("scan.intervalLabel")).toBe("10")
    expect(screen.getByRole("button", { name: "60s" })).toBeTruthy()
  })

  it("saves and starts with a saved interval below the Torznab minimum", async () => {
    pickRedOnly()
    mocks.patchSearch.mockResolvedValue(mocks.searchSettings)
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    mocks.startRun.mockResolvedValue({ id: 1 })
    renderTab()
    await screen.findByText(redSite.name)

    fireEvent.click(screen.getByRole("button", { name: "rules.saveChanges" }))
    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch.mock.calls[0][0]).toMatchObject({ indexerIds: [], gazelleSites: [redSite.site], intervalSeconds: 10 })

    fireEvent.click(screen.getByRole("button", { name: "scan.startRun" }))
    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
    expect(screen.queryByText("validation.minIntervalSeconds")).toBeNull()
  })

  it.each([
    { name: "at the pace of the running scan", nextRunAt: undefined, eta: "2026-01-01T00:03:20.000Z" },
    { name: "after a RED/OPS cooldown", nextRunAt: "2026-01-01T00:20:00Z", eta: "2026-01-01T00:23:20.000Z" },
  ])("estimates the finish of a Gazelle-only run from its status, whatever the Site pick says: $name", async ({ nextRunAt, eta }) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-01T00:00:00Z"))
    Object.assign(mocks.settings, { gazelleEnabled: true, orpheusApiKey: "ops", redactedApiKey: "red" })
    mocks.gazelleSites = [{ ...redSite, active: true, replacedIndexerIds: [] }, { ...opsSite, active: true, replacedIndexerIds: [] }]
    mocks.searchSettings = { ...defaultSearchSettings, gazelleSites: [opsSite.site] }
    mocks.searchStatus = { running: true, nextRunAt, secondsPerTorrent: 2, run: { ...runRecord(), status: "running", totalTorrents: 100, processed: 0, intervalSeconds: 0 } }
    renderTab()

    expect(await screen.findByText("scan.etaPace:100@2")).toBeTruthy()
    expect(screen.getByText(eta)).toBeTruthy()
  })
})

const enabledIndexer = { id: 3, indexer_id: "other", name: "Other", base_url: "https://other.example.invalid", enabled: true }

async function findSave() {
  return screen.findByRole("button", { name: "rules.saveChanges" })
}

function openAdvanced() {
  fireEvent.click(screen.getByRole("button", { name: /^scan\.advanced/ }))
}

function inputValue(label: string) {
  return (screen.getByLabelText(label) as HTMLInputElement).value
}

describe("LibraryTab saved fields", () => {
  const saved = {
    ...defaultSearchSettings,
    excludeCategories: ["no-cs"],
    excludeTags: ["keep-out"],
    gazelleSites: ["redacted.sh"],
    intervalSeconds: 10,
    maxAddedAgeDays: 30,
    skipIndividualEpisodes: true,
    scheduleEnabled: true,
    scheduleIntervalHours: 6,
    scheduleMaxSearches: 50,
    scheduleMaxAgeDays: 7,
  }

  it("loads every saved field into the card and saves it back unchanged", async () => {
    mocks.searchSettings = saved
    mocks.patchSearch.mockResolvedValue(saved)
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    renderTab()
    const save = await findSave()
    openAdvanced()

    expect(screen.queryByLabelText("scan.intervalLabel")).toBeNull()
    expect(screen.getByRole("switch", { name: "scan.skipIndividualEpisodesLabel" }).getAttribute("aria-checked")).toBe("true")
    expect(screen.getByRole("switch", { name: "scan.schedule.enableLabel" }).getAttribute("aria-checked")).toBe("true")
    expect(inputValue("scan.maxAddedAgeLabel")).toBe("30")
    expect(inputValue("scan.schedule.intervalLabel")).toBe("6")
    expect(inputValue("scan.schedule.maxSearchesLabel")).toBe("50")
    expect(inputValue("scan.schedule.maxAgeLabel")).toBe("7")

    fireEvent.click(save)
    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch).toHaveBeenCalledWith(saved)
  })

  it("saves the edited switches, max age and schedule", async () => {
    mocks.patchSearch.mockResolvedValue(mocks.searchSettings)
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    renderTab()
    const save = await findSave()
    openAdvanced()

    fireEvent.click(screen.getByRole("switch", { name: "scan.skipIndividualEpisodesLabel" }))
    fireEvent.change(screen.getByLabelText("scan.maxAddedAgeLabel"), { target: { value: "45" } })
    fireEvent.click(screen.getByRole("switch", { name: "scan.schedule.enableLabel" }))
    fireEvent.change(screen.getByLabelText("scan.schedule.intervalLabel"), { target: { value: "12" } })
    fireEvent.change(screen.getByLabelText("scan.schedule.maxSearchesLabel"), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("scan.schedule.maxAgeLabel"), { target: { value: "3" } })
    fireEvent.click(save)

    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch).toHaveBeenCalledWith({
      ...defaultSearchSettings,
      skipIndividualEpisodes: true,
      maxAddedAgeDays: 45,
      scheduleEnabled: true,
      scheduleIntervalHours: 12,
      scheduleMaxSearches: 2,
      scheduleMaxAgeDays: 3,
    })
  })

  it("rejects a schedule value under 1 on Save, and still lets Start run", async () => {
    mocks.indexers = [enabledIndexer]
    mocks.startRun.mockResolvedValue({ id: 1 })
    renderTab()
    const save = await findSave()

    fireEvent.click(screen.getByRole("switch", { name: "scan.schedule.enableLabel" }))
    fireEvent.change(screen.getByLabelText("scan.schedule.maxSearchesLabel"), { target: { value: "0" } })
    fireEvent.click(save)
    expect(screen.getByText("validation.atLeast")).toBeTruthy()
    expect(mocks.patchSearch).not.toHaveBeenCalled()

    await waitFor(() => expect(screen.getByRole("button", { name: "scan.startRun" }).hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "scan.startRun" }))
    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
  })

  it("sends the exclude filters with Start", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, excludeCategories: ["no-cs"], excludeTags: ["keep-out"] }
    mocks.indexers = [enabledIndexer]
    mocks.startRun.mockResolvedValue({ id: 1 })
    renderTab()
    await findSave()

    await waitFor(() => expect(screen.getByRole("button", { name: "scan.startRun" }).hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "scan.startRun" }))

    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
    expect(mocks.startRun.mock.calls[0][0]).toMatchObject({
      categories: [],
      tags: [],
      excludeCategories: ["no-cs"],
      excludeTags: ["keep-out"],
    })
  })
})

describe("LibraryTab schedule controls", () => {
  it("shows the time of the next scheduled run", async () => {
    mocks.searchStatus = { running: false, nextScheduledRunAt: "2999-01-01T06:00:00Z" }
    renderTab()

    expect(await screen.findByText("scan.schedule.nextRun:2999-01-01T06:00:00.000Z")).toBeTruthy()
  })

  it("says that a scheduled run in the past is due now", async () => {
    mocks.searchStatus = { running: false, nextScheduledRunAt: "2001-01-01T06:00:00Z" }
    renderTab()

    expect(await screen.findByText("scan.schedule.dueNow")).toBeTruthy()
  })

  it("says that a due scheduled run waits for the active run", async () => {
    mocks.searchStatus = { running: true, nextScheduledRunAt: "2001-01-01T06:00:00Z" }
    renderTab()

    expect(await screen.findByText("scan.schedule.dueAfterCurrentRun")).toBeTruthy()
  })

  it("offers Run schedule now only when the saved schedule is on", async () => {
    renderTab()
    await findSave()
    fireEvent.click(screen.getByRole("switch", { name: "scan.schedule.enableLabel" }))

    expect(screen.queryByRole("button", { name: "scan.schedule.runNow" })).toBeNull()
  })

  it("starts Run schedule now only on the settings of a save that the server has stored", async () => {
    let stored = { ...defaultSearchSettings }
    let answerGlobal: (settings: unknown) => void = () => {}
    mocks.patchSettings.mockImplementation(() => new Promise((resolve) => { answerGlobal = resolve }))
    mocks.patchSearch.mockImplementation((patch: typeof stored) => {
      stored = { ...stored, ...patch }
      return Promise.resolve(stored)
    })
    const runsOn: number[] = []
    mocks.runScheduleNow.mockImplementation(() => {
      runsOn.push(stored.scheduleMaxSearches)
      return Promise.resolve({ id: 9 })
    })
    renderTab()
    const save = await findSave()
    openAdvanced()
    fireEvent.click(screen.getByRole("switch", { name: "scan.schedule.enableLabel" }))
    fireEvent.change(screen.getByLabelText("scan.schedule.maxSearchesLabel"), { target: { value: "2" } })
    fireEvent.click(save)

    fireEvent.click(await screen.findByRole("button", { name: "scan.schedule.runNow" }))
    await act(async () => answerGlobal(mocks.settings))
    await waitFor(() => expect(stored.scheduleMaxSearches).toBe(2))
    fireEvent.click(await screen.findByRole("button", { name: "scan.schedule.runNow" }))

    await waitFor(() => expect(runsOn.length).toBeGreaterThan(0))
    expect(runsOn).toEqual([2])
  })

  it("starts a scheduled run from Run schedule now", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, scheduleEnabled: true }
    mocks.runScheduleNow.mockResolvedValue({ id: 9 })
    renderTab()

    fireEvent.click(await screen.findByRole("button", { name: "scan.schedule.runNow" }))

    await waitFor(() => expect(mocks.runScheduleNow).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("scan.schedule.runStarted"))
  })

  it("says that a run is already active when Run schedule now gets a conflict", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, scheduleEnabled: true }
    mocks.runScheduleNow.mockRejectedValue(new APIError("search run already active", 409))
    renderTab()

    fireEvent.click(await screen.findByRole("button", { name: "scan.schedule.runNow" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("scan.schedule.runAlreadyActive"))
  })

  it("turns Run schedule now off while a run is active", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, scheduleEnabled: true }
    mocks.searchStatus = { running: true }
    renderTab()

    await waitFor(() => expect(screen.getByRole("button", { name: "scan.schedule.runNow" }).hasAttribute("disabled")).toBe(true))
  })

  it("says that the active run is a scheduled run and offers Cancel", async () => {
    mocks.searchStatus = { running: true, run: { ...runRecord(), status: "running", kind: "scheduled" } }
    renderTab()

    expect(await screen.findByText(/scan\.schedule\.scheduledRunActive/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "automation.cancel" })).toBeTruthy()
  })

  it.each([
    { name: "a manual run", run: { kind: "manual" }, shown: true },
    { name: "a capped scheduled run", run: { kind: "scheduled", searchLimit: 400 }, shown: false },
  ])("shows a completion estimate for $name: $shown", async ({ run, shown }) => {
    mocks.searchStatus = { running: true, run: { ...runRecord(), ...run, status: "running", totalTorrents: 1000, processed: 10, intervalSeconds: 60 } }
    renderTab()

    await screen.findByText("scan.status")
    expect(screen.queryByText("scan.estCompletion") !== null).toBe(shown)
  })
})

function runRecord() {
  return {
    id: 7, instanceId: 1, kind: "manual", status: "success", startedAt: "2026-01-01T00:00:00Z", totalTorrents: 1, processed: 1,
    torrentsWithCrossSeeds: 1, crossSeedsAdded: 1, torrentsFailed: 0, torrentsSkipped: 0, filters: { categories: [], tags: [] }, indexerIds: [],
    createdAt: "2026-01-01T00:00:00Z", resultsKept: true, counts: { added: 1, exists: 0, skipped: 0, stranded: 0, failed: 0 }, reasonCounts: {},
  }
}

describe("LibraryTab incognito", () => {
  it("shows no planted torrent name, hash, category, tag or message on the active run", async () => {
    incognitoState.on = true
    mocks.searchStatus = {
      running: true,
      run: { ...runRecord(), status: "running", errorMessage: planted.message, filters: { categories: [planted.category], tags: [planted.tag] } },
      currentTorrent: { torrentHash: planted.hash, torrentName: planted.name, category: planted.category, tags: [planted.tag] },
    }
    renderTab()

    await screen.findByText("scan.currentlyProcessing")
    expect(plantedValuesIn(document.body.textContent)).toEqual([])
  })

  it("shows a fake name for each picked indexer", async () => {
    incognitoState.on = true
    mocks.indexers = [{ id: 1, indexer_id: "planted", name: planted.indexer, base_url: "https://planted.example.invalid", enabled: true }]
    mocks.searchSettings.indexerIds = [1]
    const fake = renderHook(() => useIncognito()).result.current
    renderTab()

    expect(await screen.findByText(fake.tracker(planted.indexer))).toBeTruthy()
    expect(plantedValuesIn(document.body.textContent)).toEqual([])
  })

  it("hides the backend error of a failed save", async () => {
    incognitoState.on = true
    mocks.patchSearch.mockRejectedValue(new Error(planted.message))
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    renderTab()

    fireEvent.click(await screen.findByRole("button", { name: "rules.saveChanges" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(plantedValuesIn(JSON.stringify(vi.mocked(toast.error).mock.calls))).toEqual([])
  })
})

describe("LibraryTab source instances", () => {
  const start = () => screen.getByRole("button", { name: "scan.startRun" })
  const remove = (name: string) => fireEvent.click(screen.getByRole("button", { name: `actions.removeItem:${name}` }))
  const add = async (name: string) => {
    fireEvent.click(screen.getByLabelText("scan.sourceInstances"))
    fireEvent.click(await screen.findByRole("option", { name }))
  }

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    mocks.instances = [movies, tv]
    mocks.indexers = [enabledIndexer]
    mocks.patchSettings.mockResolvedValue(mocks.settings)
    mocks.patchSearch.mockImplementation((patch: object) => Promise.resolve({ ...mocks.searchSettings, ...patch }))
    mocks.startRun.mockResolvedValue({ id: 1 })
  })

  it("leaves an empty saved selection empty: Start is blocked, and a save picks no instance", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, instanceIds: [] }
    renderTab()

    fireEvent.click(await findSave())
    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch.mock.calls[0][0]).toMatchObject({ instanceIds: [] })
    expect(start().hasAttribute("disabled")).toBe(true)
  })

  it("refuses to save a schedule without an instance", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, instanceIds: [] }
    renderTab()
    const save = await findSave()
    fireEvent.click(screen.getByRole("switch", { name: "scan.schedule.enableLabel" }))
    fireEvent.click(save)

    expect(screen.getByText("scan.schedule.needsInstance")).toBeTruthy()
    expect(mocks.patchSearch).not.toHaveBeenCalled()
  })

  it("starts on the instances, tags and auto-resume of the form, and saves nothing", async () => {
    renderTab()
    await findSave()
    await add("TV")
    remove("rules.tagging.tagCrossSeed")
    fireEvent.click(screen.getByRole("switch", { name: "sourceCard.autoResume" }))
    await waitFor(() => expect(start().hasAttribute("disabled")).toBe(false))
    fireEvent.click(start())

    await waitFor(() => expect(mocks.startRun).toHaveBeenCalledTimes(1))
    expect(mocks.startRun.mock.calls[0][0]).toMatchObject({ instanceIds: [1, 2], seededSearchTags: [], skipAutoResumeSeededSearch: true })
    expect(mocks.patchSearch).not.toHaveBeenCalled()
    expect(mocks.patchSettings).not.toHaveBeenCalled()
  })

  it("names a selected instance that is disabled, blocks Start when it is the only one, and lets the user remove it", async () => {
    mocks.instances = [movies, disabledTv]
    mocks.searchSettings = { ...defaultSearchSettings, instanceIds: [2] }
    renderTab()
    const save = await findSave()

    expect(screen.getByText("scan.disabledInstance:TV")).toBeTruthy()
    expect(start().hasAttribute("disabled")).toBe(true)
    await add("Movies")
    await waitFor(() => expect(start().hasAttribute("disabled")).toBe(false))
    remove("scan.disabledInstance:TV")
    fireEvent.click(save)
    await waitFor(() => expect(mocks.patchSearch).toHaveBeenCalledTimes(1))
    expect(mocks.patchSearch.mock.calls[0][0]).toMatchObject({ instanceIds: [1] })
  })

  it("offers the categories of the other instances and keeps the picked ones when one instance does not answer", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, instanceIds: [1, 2], categories: ["tv-hd"] }
    mocks.getCategories.mockImplementation((id: number) => id === 2 ? Promise.reject(new Error("offline")) : Promise.resolve({ films: { name: "films", savePath: "" } }))
    renderTab()

    expect(await screen.findByText("sourceFilters.missingFrom:TV")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("automation.includeCategories"))
    expect(await screen.findByRole("option", { name: "films" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "actions.removeItem:tv-hd" })).toBeTruthy()
  })

  it("names the saved instances for Run schedule now while the form holds other ones", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, scheduleEnabled: true }
    renderTab()
    await findSave()
    expect(screen.queryByText(/^scan\.schedule\.runNowSaved/)).toBeNull()
    await add("TV")

    expect(screen.getByText("scan.schedule.runNowSaved:Movies")).toBeTruthy()
  })

  it.each([
    { name: "no instance", instanceIds: [] as number[], reason: "instance_missing" },
    { name: "only a disabled instance", instanceIds: [2], reason: "instances_disabled" },
  ])("says why a schedule with $name cannot run, and blocks Run schedule now", async ({ instanceIds, reason }) => {
    mocks.instances = [movies, disabledTv]
    mocks.searchSettings = { ...defaultSearchSettings, instanceIds, scheduleEnabled: true }
    renderTab()

    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain(`systemNotice.kinds.library_scan_schedule_blocked.reasons.${reason}.fix`)
    expect(screen.getByRole("button", { name: "scan.schedule.runNow" }).hasAttribute("disabled")).toBe(true)
  })

  it("shows the cause of the System notice for a schedule that found no instance to search", async () => {
    mocks.searchSettings = { ...defaultSearchSettings, scheduleEnabled: true }
    mocks.notices = [{ kind: "library_scan_schedule_blocked", severity: "error", dismissible: false, reason: "instances_unavailable", cause: "Movies was not searched: connection refused", openedAt: "2026-01-01T00:00:00Z" }]
    renderTab()

    expect((await screen.findByRole("alert")).textContent).toContain("connection refused")
  })

  it("shows the instance that a run searches now, and each instance with its state, counts and outage", async () => {
    const source = { torrentsWithCrossSeeds: 0, crossSeedsAdded: 0, torrentsFailed: 0, torrentsSkipped: 0, waitingTorrents: 0, reasonCounts: {} }
    mocks.searchStatus = {
      running: true,
      run: { ...runRecord(), instanceId: undefined, status: "running" },
      currentTorrent: { instanceId: 1, torrentHash: "a".repeat(40), torrentName: "Quiet.Orchard.2024.FLAC-GRP", tags: [] },
      sources: [
        { ...source, instanceId: 1, instanceName: "Movies", state: "searching", totalTorrents: 40, processed: 12 },
        { ...source, instanceId: 2, instanceName: "TV", state: "unavailable", totalTorrents: 0, processed: 0, unavailableInstanceId: 3, unavailableInstanceName: "Seeds", unavailableCause: "connection refused" },
      ],
    }
    renderTab()

    expect(await screen.findByText("scan.currentlyProcessingOn:Movies")).toBeTruthy()
    expect(screen.getAllByRole("listitem").map(line => line.textContent)).toEqual([
      "Movies · runHistory.source.states.searching · runHistory.searched:12/40",
      "TV · runHistory.source.states.unavailablerunHistory.source.outage:Seeds connection refused",
    ])
  })
})
