/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useState, type ChangeEvent, type ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"

import { useIncognito } from "@/lib/incognito"
import i18n from "@/i18n"
import { TooltipProvider } from "@/components/ui/tooltip"
import { server } from "@/test/msw/server"
import { crossSeedRoutesKey } from "@/hooks/useCrossSeedRoutes"
import type { CrossSeedRoute, CrossSeedRouteStatus, CrossSeedRouteTestResult, FilesystemCapabilities, Instance } from "@/types"

const mocks = vi.hoisted(() => ({
  incognito: false,
  instances: { instances: [] as unknown[] },
  translation: { t: (key: string, values?: Record<string, unknown>) => values ? [key, ...Object.values(values)].join("|") : key },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [mocks.incognito, () => {}] }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => mocks.instances }))
vi.mock("@/components/ui/field-help", () => ({ FieldHelp: () => null }))
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, disabled, children }: { value: string; onValueChange: (value: string) => void; disabled?: boolean; children: ReactNode }) => (
    <select aria-label="picker" value={value} disabled={disabled} onChange={(e: ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null,
  SelectValue: () => null,
}))

import { CrossSeedRouteForm, type RouteDraft } from "../CrossSeedRouteForm"

function RouteForm({ instance, localWrite }: { instance: Instance; localWrite: boolean }) {
  const [draft, setDraft] = useState<RouteDraft | null>(null)
  return <CrossSeedRouteForm instance={instance} localWrite={localWrite} draft={draft} onDraftChange={setDraft} />
}

afterEach(() => {
  mocks.incognito = false
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const localCapabilities: FilesystemCapabilities = { read: true, identity: true, trustedIdentity: true, write: true, content: true }
const noCapabilities: FilesystemCapabilities = { read: false, identity: false, trustedIdentity: false, write: false, content: false }

function makeInstance(id: number, name: string, overrides: Partial<Instance> = {}): Instance {
  return {
    id,
    name,
    host: "http://127.0.0.1:8080",
    username: "admin",
    tlsSkipVerify: false,
    hasLocalFilesystemAccess: true,
    filesystemMode: "local",
    capabilities: localCapabilities,
    useHardlinks: true,
    hardlinkBaseDir: "/data/a, /data/b",
    hardlinkDirPreset: "flat",
    useReflinks: false,
    fallbackToRegularMode: false,
    sortOrder: 0,
    isActive: true,
    reannounceSettings: {} as Instance["reannounceSettings"],
    ...overrides,
  }
}

const source = makeInstance(1, "library")
const crossSeed = makeInstance(2, "seedbox", { useHardlinks: false, hardlinkBaseDir: "" })

function serve({ routes = [] as CrossSeedRoute[], read = null as CrossSeedRouteStatus | null, old = [] as number[] } = {}) {
  server.use(
    http.get("*/api/cross-seed/routes", () => HttpResponse.json(routes)),
    http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json(read)),
    http.get("*/api/instances/:id/capabilities", ({ params }) => HttpResponse.json(
      old.includes(Number(params.id))
        ? { webAPIVersion: "2.9.3", supportsPathAutocomplete: false }
        : { webAPIVersion: "2.11.4", supportsPathAutocomplete: true }
    ))
  )
}

function renderForm(instance: Instance, canWriteLocally = instance.capabilities.write && instance.filesystemMode === "local", seed?: (queryClient: QueryClient) => void) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(queryClient)
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouteForm instance={instance} localWrite={canWriteLocally} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return { ...view, queryClient }
}

const picker = () => screen.getByLabelText<HTMLSelectElement>("picker")
const optionNames = () => Array.from(picker().options).map(option => option.textContent).filter(Boolean)

describe("CrossSeedRouteForm picker", () => {
  const sourceOfLibrary = makeInstance(3, "other-library")
  const cases = [
    {
      name: "an instance without filesystem access",
      instance: makeInstance(1, "library", { hasLocalFilesystemAccess: false, filesystemMode: "none", capabilities: noCapabilities, useHardlinks: false }),
      reason: "automations:queryBuilder.capabilityReasons.localFilesystemAccess",
    },
    {
      name: "a remote instance in hardlink mode",
      instance: makeInstance(1, "library", { hasLocalFilesystemAccess: false, filesystemMode: "remote", capabilities: { ...noCapabilities, read: true, write: true } }),
      reason: "automations:queryBuilder.capabilityReasons.remoteInstance",
    },
    {
      name: "an instance without filesystem access that receives cross-seeds",
      instance: makeInstance(1, "library", { hasLocalFilesystemAccess: false, filesystemMode: "none", capabilities: noCapabilities, useHardlinks: false }),
      routes: [{ sourceInstanceId: 3, crossSeedInstanceId: 1, rows: [] }],
      reason: "routeForm.receivesCrossSeeds|other-library",
    },
    {
      name: "an instance in regular mode",
      instance: makeInstance(1, "library", { useHardlinks: false }),
      reason: "routeForm.needsLinkMode",
    },
  ]

  it.each(cases)("is turned off with the reason on $name", async ({ instance, routes, reason }) => {
    mocks.instances.instances = [instance, crossSeed, sourceOfLibrary]
    serve({ routes })
    renderForm(instance)

    expect(await screen.findByText(reason)).toBeTruthy()
    expect(i18n.exists(reason.split("|")[0], { ns: "crossseed" })).toBe(true)
    expect(picker().disabled).toBe(true)
    expect(screen.queryByRole("button", { name: "routeForm.testRoute" })).toBeNull()
  })

  it("is turned on for a local instance in hardlink mode", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    expect(picker().disabled).toBe(false)
  })

  it("leaves out the instance itself, routed, old, remote, and turned-off instances", async () => {
    mocks.instances.instances = [
      source,
      crossSeed,
      makeInstance(3, "old"),
      makeInstance(4, "remote", { filesystemMode: "remote" }),
      makeInstance(5, "off", { isActive: false }),
      makeInstance(6, "routed"),
      makeInstance(7, "shared"),
    ]
    serve({ routes: [{ sourceInstanceId: 6, crossSeedInstanceId: 7, rows: [] }], old: [3] })
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox", "shared"]))
  })
})

describe("CrossSeedRouteForm rows", () => {
  it("shows one row for each base folder, saves the typed paths, and marks the route Unsaved from the first edit until the save lands", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    const saves: unknown[] = []
    server.use(http.put("*/api/cross-seed/routes/1", async ({ request }) => {
      saves.push(await request.json())
      return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
    }))
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    expect(screen.queryByText("form.unsaved")).toBeNull()
    fireEvent.change(picker(), { target: { value: "2" } })
    expect(screen.getByText("form.unsaved")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("/data/a"), { target: { value: " /mnt/a " } })
    expect(screen.getByLabelText<HTMLInputElement>("/data/b").value).toBe("")
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    await waitFor(() => expect(saves).toEqual([{
      crossSeedInstanceId: 2,
      rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }, { baseDir: "/data/b", mappedPath: "" }],
    }]))
    await waitFor(() => expect(screen.queryByText("form.unsaved")).toBeNull())
  })

  it.each([
    { name: "nested folders", a: "/mnt/data", b: "/mnt/data/b" },
    { name: "an empty row inside a mapped row", a: "/data", b: "" },
    { name: "drive letters in another case", a: "D:\\Data", b: "d:/data" },
    { name: "folders that nest after .. is resolved", a: "/mnt/x/../data", b: "/mnt/data/b" },
    { name: "a UNC share and a .. above it", a: "//nas/share/../a", b: "//nas/share/a/b" },
  ])("refuses two rows that map to $name", async ({ a, b }) => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("/data/a"), { target: { value: a } })
    fireEvent.change(screen.getByLabelText("/data/b"), { target: { value: b } })

    expect(screen.getByText("routeForm.overlap|/data/a|/data/b")).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.saveRoute" }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.testRoute" }).disabled).toBe(true)
  })

  it("resolves .. before it compares two rows", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("/data/a"), { target: { value: "/mnt/a" } })
    fireEvent.change(screen.getByLabelText("/data/b"), { target: { value: "/mnt/a/../b" } })

    expect(screen.queryByText("routeForm.overlap|/data/a|/data/b")).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.saveRoute" }).disabled).toBe(false)
  })

  it("gives each form its own row inputs when two Source instances share a base folder", async () => {
    const other = makeInstance(3, "other-library")
    mocks.instances.instances = [source, crossSeed, other]
    serve()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <RouteForm instance={source} localWrite />
        <RouteForm instance={other} localWrite />
      </QueryClientProvider>
    )

    const pickers = screen.getAllByLabelText<HTMLSelectElement>("picker")
    await waitFor(() => expect(pickers[1].options.length).toBeGreaterThan(1))
    for (const each of pickers) fireEvent.change(each, { target: { value: "2" } })

    expect(new Set(screen.getAllByLabelText("/data/a")).size).toBe(2)
  })

  it("shows one row for two spellings of one base folder", async () => {
    const instance = makeInstance(1, "library", { hardlinkBaseDir: "/data/a, /data/a/, /data/b" })
    mocks.instances.instances = [instance, crossSeed]
    serve()
    renderForm(instance)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })

    expect(screen.getAllByRole("textbox")).toEqual([screen.getByLabelText("/data/a"), screen.getByLabelText("/data/b")])
  })

  it("does not save while it could not read the route list", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    server.use(http.get("*/api/cross-seed/routes", () => HttpResponse.json({ error: "boom" }, { status: 500 })))
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })

    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.saveRoute" }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.testRoute" }).disabled).toBe(true)
  })

  it("keeps the saved paths and Save off until the route reads refresh", async () => {
    mocks.instances.instances = [source, crossSeed]
    const before: CrossSeedRouteStatus = { sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: null }, { baseDir: "/data/b", mappedPath: "", routedTorrents: null }] }
    serve({ routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: before.rows }] })
    let reads = 0
    let release = () => {}
    const refreshed = new Promise<void>(resolve => { release = resolve })
    server.use(
      http.get("*/api/cross-seed/routes/:id", async () => {
        reads++
        if (reads > 2) await refreshed
        return HttpResponse.json(before)
      }),
      http.put("*/api/cross-seed/routes/1", () => HttpResponse.json(before))
    )
    renderForm(source)

    fireEvent.change(await screen.findByLabelText("/data/a"), { target: { value: "/mnt/new" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "routeForm.saveRoute" }))
    await waitFor(() => expect(reads).toBe(3))

    expect(screen.getByLabelText<HTMLInputElement>("/data/a").value).toBe("/mnt/new")
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.saveRoute" }).disabled).toBe(true)
    release()
  })

  it("shows a saved route, a new base folder as an empty row, and the broken rule", async () => {
    const instance = makeInstance(1, "library", { hardlinkBaseDir: "/data/a, /data/new" })
    mocks.instances.instances = [instance, crossSeed]
    serve({
      routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }],
      read: {
        sourceInstanceId: 1,
        crossSeedInstanceId: 2,
        rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: null }, { baseDir: "/data/new", mappedPath: "", routedTorrents: null }],
        brokenRule: "Cross-seed instance unavailable: seedbox: offline",
      },
    })
    renderForm(instance)

    expect(await screen.findByText("routeForm.brokenRule|Cross-seed instance unavailable: seedbox: offline")).toBeTruthy()
    expect(picker().value).toBe("2")
    expect(screen.getByLabelText<HTMLInputElement>("/data/a").value).toBe("/mnt/a")
    expect(screen.getByLabelText<HTMLInputElement>("/data/new").value).toBe("")
    expect(screen.getByRole("button", { name: "routeForm.clearRoute" })).toBeTruthy()
  })

  it("does not save or test a saved route that it could not read", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve({ routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }] })
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json({ error: "boom" }, { status: 500 })))
    renderForm(source)

    expect(await screen.findByLabelText("/data/a")).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.saveRoute" }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.testRoute" }).disabled).toBe(true)
  })

  it("suggests folders of the Cross-seed instance", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    const listed: string[] = []
    server.use(http.get("*/api/instances/:id/getDirectoryContent", ({ params, request }) => {
      listed.push(`${params.id}:${new URL(request.url).searchParams.get("dirPath")}`)
      return HttpResponse.json(["/mnt/movies", "/mnt/tv"])
    }))
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })
    const row = await screen.findByLabelText("/data/a")
    await waitFor(() => {
      fireEvent.change(row, { target: { value: "/mnt/" } })
      expect(screen.getByRole("button", { name: "/mnt/tv" })).toBeTruthy()
    })
    expect(listed).toContain("2:/mnt/")
  })
})

it("masks saved mappings, warnings, suggestions and Test route results in incognito mode", async () => {
  mocks.incognito = true
  const fake = renderHook(() => useIncognito()).result.current
  mocks.instances.instances = [source, crossSeed]
  const rows = [
    { baseDir: "/private-base", mappedPath: "/private-target", routedTorrents: 0 },
    { baseDir: "/private-other", mappedPath: "/private-second", routedTorrents: 0 },
  ]
  const read = { sourceInstanceId: 1, crossSeedInstanceId: 2, rows, brokenRule: "missing /private-folder" }
  serve({ routes: [read], read })
  const tests: unknown[] = []
  server.use(
    http.get("*/api/instances/2/getDirectoryContent", () => HttpResponse.json(["/private-suggestion"])),
    http.post("*/api/cross-seed/routes/1/test", async ({ request }) => {
      tests.push(await request.json())
      return HttpResponse.json({ rows: [{ baseDir: "/private-base", listedPath: "/private-listed", result: "cannotWrite", error: "mkdir /private-error" }] })
    })
  )
  renderForm(source)
  const [first, second] = await screen.findAllByRole<HTMLInputElement>("textbox")
  expect(screen.getByLabelText(fake.savePath(rows[0].baseDir))).toBe(first)
  expect(first.value).toBe("")
  expect(first.placeholder).toBe(fake.savePath(rows[0].mappedPath))
  expect(document.body.innerHTML).not.toContain("private-")
  fireEvent.click(screen.getByRole("button", { name: "routeForm.testRoute" }))
  const result = await screen.findByRole("listitem")
  expect(result.textContent).toContain(fake.savePath("/private-listed"))
  expect(result.textContent).toContain("crossseed:routeForm.testResult.cannotWrite")
  expect(result.textContent).toContain("transfers:incognitoHidden")
  expect(result.textContent).not.toContain("private-")
  expect(tests).toEqual([{ crossSeedInstanceId: 2, rows: rows.map(({ baseDir, mappedPath }) => ({ baseDir, mappedPath })) }])

  fireEvent.change(first, { target: { value: "/private-second/child" } })
  expect(screen.getByText(/^routeForm.overlap/).textContent).toBe(`routeForm.overlap|${fake.savePath(rows[0].baseDir)}|${fake.savePath(rows[1].baseDir)}`)
  fireEvent.change(first, { target: { value: "/p" } })
  const suggestion = await screen.findByRole("button", { name: fake.savePath("/private-suggestion/") })
  const shown = suggestion.textContent
  fireEvent.click(suggestion)
  expect(first.value).toBe("")
  expect(first.placeholder).toBe(shown)
  expect(second.placeholder).toBe(fake.savePath(rows[1].mappedPath))
  expect(document.body.innerHTML).not.toContain("private-")
  fireEvent.click(screen.getByRole("button", { name: "routeForm.testRoute" }))
  await waitFor(() => expect(tests[1]).toMatchObject({ rows: [{ mappedPath: "/private-suggestion/" }, { mappedPath: "/private-second" }] }))
})

it("browses hidden subfolders and only looks up root when the user types its separator", async () => {
  mocks.incognito = true
  const fake = renderHook(() => useIncognito()).result.current
  mocks.instances.instances = [source, crossSeed]
  serve()
  const listed: string[] = []
  const saves: unknown[] = []
  const folders: Record<string, string[]> = {
    "/parent/": ["/parent/data"],
    "/parent/data/": ["/parent/data/tv/"],
    "/parent/data/tv/": ["/parent/data/tv/series"],
    "\\\\vault\\": ["\\\\vault\\Share"],
    "/": ["D:\\"],
    "D:\\": ["D:\\media"],
    "D:\\media\\": ["D:\\media\\shows"],
  }
  server.use(
    http.get("*/api/instances/2/getDirectoryContent", ({ request }) => {
      const dir = new URL(request.url).searchParams.get("dirPath")!
      listed.push(dir)
      return HttpResponse.json(folders[dir] ?? [])
    }),
    http.put("*/api/cross-seed/routes/1", async ({ request }) => {
      saves.push(await request.json())
      return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
    })
  )
  const { queryClient } = renderForm(source)
  await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
  fireEvent.change(picker(), { target: { value: "2" } })
  const input = screen.getByLabelText<HTMLInputElement>(fake.savePath("/data/a"))
  const type = (value: string) => fireEvent.change(input, { target: { value } })
  const suggestion = (path: string) => screen.findByRole("button", { name: fake.savePath(path) })
  type("/parent/d")
  fireEvent.click(await suggestion("/parent/data/"))
  expect(input.placeholder).toBe(fake.savePath("/parent/data/"))
  fireEvent.click(await suggestion("/parent/data/tv/"))
  await suggestion("/parent/data/tv/series/")
  expect(input.placeholder).toBe(fake.savePath("/parent/data/tv/"))
  fireEvent(input, new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true }))
  expect(input.placeholder).toBe("routeForm.samePathPlaceholder")
  expect(screen.queryByRole("button", { name: fake.savePath("/parent/data/tv/series/") })).toBeNull()
  type("/parent/d")
  fireEvent.click(await suggestion("/parent/data/"))
  await suggestion("/parent/data/tv/")
  type("t")
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
  type("tv")
  expect(screen.queryByRole("button", { name: fake.savePath("/parent/data/tv/series/") })).toBeNull()
  type("D:")
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
  expect(listed).toEqual(["/parent/", "/parent/data/", "/parent/data/tv/"])
  type("\\\\vault\\")
  fireEvent.click(await suggestion("\\\\vault\\Share\\"))
  expect(input.placeholder).toBe(fake.savePath("\\\\vault\\Share\\"))
  await waitFor(() => expect(listed).toContain("\\\\vault\\Share\\"))
  type("/")
  fireEvent.click(await suggestion("D:\\"))
  expect(input.placeholder).toBe(fake.savePath("D:\\"))
  fireEvent.click(await suggestion("D:\\media\\"))
  expect(input.placeholder).toBe(fake.savePath("D:\\media\\"))
  await suggestion("D:\\media\\shows\\")
  fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))
  await waitFor(() => expect(saves[0]).toMatchObject({ rows: [{ mappedPath: "D:\\media\\" }, { mappedPath: "" }] }))
  expect(listed).toEqual(["/parent/", "/parent/data/", "/parent/data/tv/", "\\\\vault\\", "\\\\vault\\Share\\", "/", "D:\\", "D:\\media\\"])
})

describe("CrossSeedRouteForm Test route", () => {
  async function runTest(result: CrossSeedRouteTestResult) {
    mocks.instances.instances = [source, crossSeed]
    serve()
    const tests: unknown[] = []
    server.use(http.post("*/api/cross-seed/routes/1/test", async ({ request }) => {
      tests.push(await request.json())
      return HttpResponse.json(result)
    }))
    renderForm(source)

    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("/data/a"), { target: { value: "/mnt/a" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.testRoute" }))
    return tests
  }

  it("tests the rows in the form and shows the result of each folder", async () => {
    const tests = await runTest({
      rows: [
        { baseDir: "/data/a", listedPath: "/mnt/a", result: "seesFolderNotMarker" },
        { baseDir: "/data/b", listedPath: "/data/b", result: "cannotWrite", error: "permission denied" },
      ],
    })

    expect(await screen.findByText("routeForm.testResultRow|/data/a|/mnt/a|crossseed:routeForm.testResult.seesFolderNotMarker")).toBeTruthy()
    expect(screen.getByText("routeForm.testResultRow|/data/b|/data/b|crossseed:routeForm.testResult.cannotWrite")).toBeTruthy()
    expect(screen.getByText("routeForm.markerHint")).toBeTruthy()
    expect(screen.getByText("permission denied")).toBeTruthy()
    expect(tests).toEqual([{ crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }, { baseDir: "/data/b", mappedPath: "" }] }])

    fireEvent.change(screen.getByLabelText("/data/b"), { target: { value: "/mnt/b" } })
    expect(screen.queryByText("routeForm.markerHint")).toBeNull()
  })

  it("shows Cross-seed instance unavailable once", async () => {
    await runTest({ crossSeedUnavailable: "Cross-seed instance unavailable: seedbox: offline", rows: [] })

    expect(await screen.findAllByText("routeStatus.unavailable")).toHaveLength(1)
    expect(screen.getByText("seedbox: offline")).toBeTruthy()
  })
})

describe("CrossSeedRouteForm confirm", () => {
  const otherCrossSeed = makeInstance(3, "seedbox2", { useHardlinks: false, hardlinkBaseDir: "" })

  function serveSaved(routedA: number | null = 3) {
    mocks.instances.instances = [source, crossSeed, otherCrossSeed]
    const writes: string[] = []
    serve({
      routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }, { baseDir: "/data/b", mappedPath: "/mnt/b" }] }],
      read: {
        sourceInstanceId: 1,
        crossSeedInstanceId: 2,
        rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: routedA }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }],
      },
    })
    server.use(
      http.put("*/api/cross-seed/routes/1", () => {
        writes.push("save")
        return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
      }),
      http.delete("*/api/cross-seed/routes/1", () => {
        writes.push("clear")
        return new HttpResponse(null, { status: 204 })
      })
    )
    renderForm(source)
    return writes
  }

  const confirmButton = async () => within(await screen.findByRole("alertdialog")).getByRole("button", { name: /^routeForm\.(saveRoute|clearRoute)$/ })

  it("keeps the typed mapping on cancel and hides route failures in incognito mode", async () => {
    mocks.incognito = true
    const writes = serveSaved()
    const [first, second] = await screen.findAllByRole<HTMLInputElement>("textbox")
    fireEvent.change(first, { target: { value: "/replacement" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "routeConfirm.cancel" }))
    expect(writes).toEqual([])
    expect(first.value).toBe("/replacement")
    expect(second.value).toBe("")

    server.use(http.post("*/api/cross-seed/routes/1/test", () => HttpResponse.json({ error: "cannot list /mnt/b" }, { status: 400 })))
    fireEvent.click(screen.getByRole("button", { name: "routeForm.testRoute" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("routeForm.testFailed", expect.anything()))
    const detail = vi.mocked(toast.error).mock.lastCall?.[1]?.description
    if (typeof detail === "function") throw new Error("Expected a rendered route failure")
    const message = render(<>{detail}</>)
    expect(message.container.textContent).toBe("transfers:incognitoHidden")
  })

  it("asks before a row edit, with the routed torrents under the edited row", async () => {
    const writes = serveSaved()
    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    expect(await screen.findByText("routeConfirm.count|library|seedbox|3")).toBeTruthy()
    expect(screen.getByText("routeConfirm.orphanScan|library|seedbox")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "routeConfirm.cancel" }))
    expect(writes).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))
    fireEvent.click(await confirmButton())
    await waitFor(() => expect(writes).toEqual(["save"]))
  })

  it("saves nothing and reloads the form when another tab changed the route", async () => {
    const writes = serveSaved()
    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    const changed = { sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/other", routedTorrents: 3 }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }] }
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json(changed)))
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    expect(await screen.findByDisplayValue("/mnt/other")).toBeTruthy()
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith("routeConfirm.routeChanged|library")
    expect(screen.queryByText("routeConfirm.title")).toBeNull()
    expect(writes).toEqual([])
  })

  it("saves nothing when another tab saved a route that the form does not know", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    const writes: string[] = []
    server.use(
      http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 3 }] })),
      http.put("*/api/cross-seed/routes/1", () => {
        writes.push("save")
        return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
      })
    )
    renderForm(source)
    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    fireEvent.change(picker(), { target: { value: "2" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("routeConfirm.routeChanged|library"))
    expect(writes).toEqual([])
  })

  it("counts the routed torrents of the route read at Save, not of the older form read", async () => {
    serveSaved()
    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    const fresh = { sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 9 }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }] }
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json(fresh)))
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    expect(await screen.findByText("routeConfirm.count|library|seedbox|9")).toBeTruthy()
  })

  it("saves a new route when another tab cleared the route and an old route read is still cached", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve()
    const writes: string[] = []
    server.use(http.put("*/api/cross-seed/routes/1", () => {
      writes.push("save")
      return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
    }))
    renderForm(source, true, queryClient => {
      queryClient.setQueryData([...crossSeedRoutesKey, 1, source.hardlinkBaseDir], { sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/old", routedTorrents: 3 }] })
    })
    await waitFor(() => expect(optionNames()).toEqual(["seedbox"]))
    expect(screen.queryByDisplayValue("/mnt/old")).toBeNull()
    fireEvent.change(picker(), { target: { value: "2" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    await waitFor(() => expect(writes).toEqual(["save"]))
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled()
  })

  it("saves nothing and says so when the check of Save cannot read the route", async () => {
    const writes = serveSaved()
    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json({ error: "boom" }, { status: 500 })))
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("routeConfirm.routeReadFailed|library", expect.anything()))
    expect(screen.queryByText("routeConfirm.title")).toBeNull()
    expect(writes).toEqual([])
  })

  it("asks before a change of Cross-seed instance, with the routed torrents under all rows", async () => {
    const writes = serveSaved()
    await screen.findByDisplayValue("/mnt/a")
    await waitFor(() => expect(optionNames()).toContain("seedbox2"))
    fireEvent.change(picker(), { target: { value: "3" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    expect(await screen.findByText("routeConfirm.count|library|seedbox|7")).toBeTruthy()
    fireEvent.click(await confirmButton())
    await waitFor(() => expect(writes).toEqual(["save"]))
  })

  it("says the count is unknown when a row has no count", async () => {
    serveSaved(null)
    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    expect(await screen.findByText("routeConfirm.countUnknown|library|seedbox")).toBeTruthy()
  })

  it("saves with no confirm when no saved row changes", async () => {
    const writes = serveSaved()
    await screen.findByDisplayValue("/mnt/a")
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    await waitFor(() => expect(writes).toEqual(["save"]))
    expect(screen.queryByText("routeConfirm.title")).toBeNull()
  })

  it("asks first when the user maps a base folder added after the save", async () => {
    const instance = makeInstance(1, "library", { hardlinkBaseDir: "/data/a, /data/new" })
    mocks.instances.instances = [instance, crossSeed]
    const writes: string[] = []
    serve({
      routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }],
      read: {
        sourceInstanceId: 1,
        crossSeedInstanceId: 2,
        rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 3 }, { baseDir: "/data/new", mappedPath: "", routedTorrents: 2 }],
      },
    })
    server.use(http.put("*/api/cross-seed/routes/1", () => {
      writes.push("save")
      return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
    }))
    renderForm(instance)

    await screen.findByDisplayValue("/mnt/a")
    fireEvent.change(screen.getByLabelText("/data/new"), { target: { value: "/mnt/new" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    expect(await screen.findByText("routeConfirm.count|library|seedbox|2")).toBeTruthy()
    expect(writes).toEqual([])
    fireEvent.click(await confirmButton())
    await waitFor(() => expect(writes).toEqual(["save"]))
  })

  it("keeps Save and Clear off while a cached route read refetches", async () => {
    mocks.instances.instances = [source, crossSeed]
    let answerRead: (() => void) | undefined
    serve({ routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }] })
    server.use(http.get("*/api/cross-seed/routes/:id", () => new Promise<Response>(resolve => {
      answerRead = () => resolve(HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/new", routedTorrents: 1 }] }))
    })))
    renderForm(source, undefined, queryClient => {
      queryClient.setQueryData([...crossSeedRoutesKey, 1, source.hardlinkBaseDir], { sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 1 }] })
    })
    const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name })

    await waitFor(() => expect(answerRead).toBeDefined())
    expect(button("routeForm.saveRoute").disabled).toBe(true)
    expect(button("routeForm.clearRoute").disabled).toBe(true)
    answerRead?.()
    await screen.findByDisplayValue("/mnt/new")
    await waitFor(() => expect(button("routeForm.saveRoute").disabled).toBe(false))
    expect(button("routeForm.clearRoute").disabled).toBe(false)
  })

  it("lets a route clear go on with an unknown count when the route read fails", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve({ routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }] })
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json({ error: "boom" }, { status: 500 })))
    renderForm(source)
    await screen.findByLabelText("/data/a")
    fireEvent.click(screen.getByRole("button", { name: "routeForm.clearRoute" }))

    expect(await screen.findByText("routeConfirm.countUnknown|library|seedbox")).toBeTruthy()
    expect((await confirmButton() as HTMLButtonElement).disabled).toBe(false)
  })

  it("opens no clear dialog and reloads the form when the route read finds the route gone", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve({ routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }] })
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json(null)))
    renderForm(source)
    await screen.findByLabelText("/data/a")
    fireEvent.click(screen.getByRole("button", { name: "routeForm.clearRoute" }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("routeConfirm.routeChanged|library"))
    expect(screen.queryByText("routeConfirm.title")).toBeNull()
  })

  it("keeps Save off and says the count is unknown when a later route read fails", async () => {
    mocks.instances.instances = [source, crossSeed]
    serve({ routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a" }] }] })
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json(null)))
    const { queryClient } = renderForm(source)
    await screen.findByLabelText("/data/a")
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json({ error: "boom" }, { status: 500 })))
    await act(() => queryClient.refetchQueries({ queryKey: [...crossSeedRoutesKey, 1] }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "routeForm.saveRoute" }).disabled).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: "routeForm.clearRoute" }))

    expect(await screen.findByText("routeConfirm.countUnknown|library|seedbox")).toBeTruthy()
  })

  it("opens no clear dialog and reloads the form when another tab moved the route to another Cross-seed instance", async () => {
    const writes = serveSaved()
    await screen.findByDisplayValue("/mnt/a")
    server.use(http.get("*/api/cross-seed/routes/:id", () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 3, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 1 }] })))
    fireEvent.click(screen.getByRole("button", { name: "routeForm.clearRoute" }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith("routeConfirm.routeChanged|library"))
    expect(screen.queryByText("routeConfirm.title")).toBeNull()
    expect(writes).toEqual([])
  })

  it("asks before a route clear and says the Cross-seed instance keeps the routed torrents", async () => {
    const writes = serveSaved()
    await screen.findByDisplayValue("/mnt/a")
    fireEvent.click(screen.getByRole("button", { name: "routeForm.clearRoute" }))

    expect(await screen.findByText("routeConfirm.count|library|seedbox|7")).toBeTruthy()
    expect(screen.getByText("routeConfirm.clear|library|seedbox")).toBeTruthy()
    expect(writes).toEqual([])
    fireEvent.click(await confirmButton())
    await waitFor(() => expect(writes).toEqual(["clear"]))
  })

  it("keeps the route protection confirm locked while saving and open on failure", async () => {
    serveSaved()
    let failSave: () => void = () => {}
    server.use(
      http.put("*/api/cross-seed/routes/1", () => new Promise<Response>(resolve => {
        failSave = () => resolve(HttpResponse.json({ error: "save failed" }, { status: 500 }))
      }))
    )
    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    const confirm = await confirmButton() as HTMLButtonElement
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" })
    expect(screen.queryByRole("alertdialog")).not.toBeNull()

    failSave()
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(screen.queryByRole("alertdialog")).not.toBeNull()
  })

  it.each([
    {
      name: "Clear retry sends nothing and reloads when another session moved the route",
      action: "clear" as const,
      nextRead: () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 3, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 1 }] }),
      expectedWrites: 1,
      expectedErrorToast: "routeConfirm.routeChanged|library",
      expectedSuccessToast: null,
      staysOpen: false,
    },
    {
      name: "Clear retry sends nothing and reloads when another session edited a mapped path on the same destination",
      action: "clear" as const,
      nextRead: () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/other", routedTorrents: 3 }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }] }),
      expectedWrites: 1,
      expectedErrorToast: "routeConfirm.routeChanged|library",
      expectedSuccessToast: null,
      staysOpen: false,
    },
    {
      name: "Clear retry reports success and sends nothing when the route is already cleared",
      action: "clear" as const,
      nextRead: () => HttpResponse.json(null),
      expectedWrites: 1,
      expectedErrorToast: null,
      expectedSuccessToast: "routeForm.cleared",
      staysOpen: false,
    },
    {
      name: "Clear retry sends nothing and stays open when the route re-read fails",
      action: "clear" as const,
      nextRead: () => HttpResponse.json({ error: "boom" }, { status: 500 }),
      expectedWrites: 1,
      expectedErrorToast: "routeConfirm.routeReadFailed|library",
      expectedSuccessToast: null,
      staysOpen: true,
    },
    {
      name: "Save retry sends nothing and reloads when another session edited the route",
      action: "save" as const,
      nextRead: () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/other", routedTorrents: 3 }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }] }),
      expectedWrites: 1,
      expectedErrorToast: "routeConfirm.routeChanged|library",
      expectedSuccessToast: null,
      staysOpen: false,
    },
    {
      name: "Save retry reports success and sends nothing when the requested route is already saved",
      action: "save" as const,
      nextRead: () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/x", routedTorrents: 3 }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }] }),
      expectedWrites: 1,
      expectedErrorToast: null,
      expectedSuccessToast: "routeForm.saved",
      staysOpen: false,
    },
    {
      name: "Save retry sends nothing and stays open when the route re-read fails",
      action: "save" as const,
      nextRead: () => HttpResponse.json({ error: "boom" }, { status: 500 }),
      expectedWrites: 1,
      expectedErrorToast: "routeConfirm.routeReadFailed|library",
      expectedSuccessToast: null,
      staysOpen: true,
    },
    {
      name: "Save retry succeeds when the route has not changed",
      action: "save" as const,
      nextRead: () => HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [{ baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 3 }, { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 }] }),
      expectedWrites: 2,
      expectedErrorToast: null,
      expectedSuccessToast: "routeForm.saved",
      staysOpen: false,
    },
  ])("$name", async ({ action, nextRead, expectedWrites, expectedErrorToast, expectedSuccessToast, staysOpen }) => {
    serveSaved()
    let attempts = 0
    server.use(
      http.put("*/api/cross-seed/routes/1", () => {
        attempts++
        if (attempts === 1) return HttpResponse.json({ error: "save failed" }, { status: 500 })
        return HttpResponse.json({ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: [] })
      }),
      http.delete("*/api/cross-seed/routes/1", () => {
        attempts++
        if (attempts === 1) return HttpResponse.json({ error: "clear failed" }, { status: 500 })
        return new HttpResponse(null, { status: 204 })
      })
    )

    if (action === "save") {
      fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
      fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))
    } else {
      await screen.findByDisplayValue("/mnt/a")
      fireEvent.click(screen.getByRole("button", { name: "routeForm.clearRoute" }))
    }

    const confirm = await confirmButton() as HTMLButtonElement
    fireEvent.click(confirm)
    await waitFor(() => expect(attempts).toBe(1))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    vi.mocked(toast.error).mockClear()
    vi.mocked(toast.success).mockClear()

    server.use(http.get("*/api/cross-seed/routes/:id", nextRead))
    fireEvent.click(confirm)

    if (expectedErrorToast) {
      await waitFor(() => expect(vi.mocked(toast.error).mock.calls.some(([message]) => message === expectedErrorToast)).toBe(true))
    }
    if (expectedSuccessToast) {
      await waitFor(() => expect(vi.mocked(toast.success).mock.calls.some(([message]) => message === expectedSuccessToast)).toBe(true))
      expect(vi.mocked(toast.error)).not.toHaveBeenCalled()
    }
    if (staysOpen) {
      await waitFor(() => expect(confirm.disabled).toBe(false))
      expect(screen.queryByRole("alertdialog")).not.toBeNull()
    } else {
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    }
    expect(attempts).toBe(expectedWrites)
  })

  it("submits the confirmed route snapshot on retry even if an instance poll changes hardlinkBaseDir while confirm is open", async () => {
    mocks.instances.instances = [source, crossSeed]
    const initial: CrossSeedRouteStatus = {
      sourceInstanceId: 1,
      crossSeedInstanceId: 2,
      rows: [
        { baseDir: "/data/a", mappedPath: "/mnt/a", routedTorrents: 3 },
        { baseDir: "/data/b", mappedPath: "/mnt/b", routedTorrents: 4 },
      ],
    }
    serve({
      routes: [{ sourceInstanceId: 1, crossSeedInstanceId: 2, rows: initial.rows.map(({ baseDir, mappedPath }) => ({ baseDir, mappedPath })) }],
      read: initial,
    })
    const bodies: unknown[] = []
    server.use(
      http.put("*/api/cross-seed/routes/1", async ({ request }) => {
        bodies.push(await request.json())
        if (bodies.length === 1) return HttpResponse.json({ error: "save failed" }, { status: 500 })
        return HttpResponse.json(initial)
      })
    )
    const { rerender, queryClient } = renderForm(source)

    fireEvent.change(await screen.findByDisplayValue("/mnt/a"), { target: { value: "/mnt/x" } })
    fireEvent.click(screen.getByRole("button", { name: "routeForm.saveRoute" }))

    const confirm = await confirmButton() as HTMLButtonElement
    fireEvent.click(confirm)
    await waitFor(() => expect(bodies).toHaveLength(1))
    await waitFor(() => expect(confirm.disabled).toBe(false))

    let routeReads = 0
    server.use(
      http.get("*/api/cross-seed/routes/:id", () => {
        routeReads++
        if (routeReads === 1) return HttpResponse.json({ error: "transient" }, { status: 500 })
        return HttpResponse.json(initial)
      })
    )
    const polled = makeInstance(1, "library", { hardlinkBaseDir: "/data/a, /data/b, /data/c" })
    rerender(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouteForm instance={polled} localWrite />
        </TooltipProvider>
      </QueryClientProvider>
    )
    await screen.findByLabelText("/data/c")
    await waitFor(() => expect(confirm.disabled).toBe(false))

    fireEvent.click(confirm)
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies[1]).toEqual(bodies[0])
  })
})
