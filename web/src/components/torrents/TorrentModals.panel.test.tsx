/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Accordion } from "@/components/ui/accordion"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import { stubPhone } from "@/test/stubPhone"
import type { DiscScanRun, ManualCrossSeedProposalsResponse, TorrentFile } from "@/types"
import type { DiscScans } from "@/hooks/useDiscScans"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AddTorrentDialog } from "./AddTorrentDialog"
import { CrossSeedDialog, type CrossSeedDialogProps } from "./CrossSeedDialog"
import { FilterViewsSection } from "./FilterViewsSection"
import { ManualCrossSeedDialog } from "./ManualCrossSeedDialog"
import {
  CreateCategoryDialog,
  CreateTagDialog,
  DeleteCategoryDialog,
  DeleteEmptyCategoriesDialog,
  DeleteTagDialog,
  DeleteUnusedTagsDialog,
  EditCategoryDialog
} from "./TagCategoryManagement"
import { TorrentCreationTasksDialog } from "./TorrentCreationTasksDialog"
import { TorrentCreatorDialog } from "./TorrentCreatorDialog"
import { TorrentDetailsPanel } from "./TorrentDetailsPanel"
import { TorrentDiscReportDialog } from "./TorrentDiscReportDialog"
import { TorrentFileMediaInfoDialog } from "./TorrentFileMediaInfoDialog"

const mocks = vi.hoisted(() => ({
  api: {
    addTorrent: vi.fn(),
    checkTorrentDuplicates: vi.fn(),
    getInstancePreferenceView: vi.fn(),
    getManualCrossSeedProposals: vi.fn(),
    checkManualAssemble: vi.fn(),
    applyManualAssemble: vi.fn(),
    applyManualCrossSeed: vi.fn(),
    listCrossSeedRoutes: vi.fn(),
    getInstances: vi.fn(),
    createTorrent: vi.fn(),
    getTorrentCreationTasks: vi.fn(),
    getTorrentFileMediaInfo: vi.fn(),
    addPeersToTorrents: vi.fn(),
    banPeers: vi.fn(),
    bulkAction: vi.fn(),
    createTags: vi.fn(),
    deleteTags: vi.fn(),
    createCategory: vi.fn(),
    editCategory: vi.fn(),
    removeCategories: vi.fn(),
  },
  metadata: {
    data: {
      categories: { movies: { name: "movies", savePath: "/data/movies" } },
      tags: ["hd", "freeleech"],
    },
  },
  detailTab: { data: undefined, isLoading: false, error: null },
  matches: { matchingTorrents: [], isLoadingMatches: false, allInstances: [] },
}))

vi.mock("@/lib/api", () => ({ api: mocks.api }))
vi.mock("@/lib/manual-cross-seed", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/manual-cross-seed")>(),
  fileToBase64: async () => "dG9ycmVudA==",
}))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => mocks.metadata }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({
  useInstanceCapabilities: () => ({ data: { supportsTorrentTmpPath: false, supportsPathAutocomplete: false, supportsTorrentCreation: true } }),
}))
vi.mock("@/hooks/useInstanceTrackers", () => ({ useInstanceTrackers: () => ({ data: {}, isPending: false }) }))
vi.mock("@/hooks/useQBittorrentAppInfo", () => ({
  useQBittorrentAppInfo: () => ({ versionInfo: { isLibtorrent2: true, libtorrentMajorVersion: 2 } }),
}))
vi.mock("@/hooks/usePathAutocomplete", () => ({
  usePathAutocomplete: (onSelect: (path: string) => void) => ({
    suggestions: [],
    showSuggestions: false,
    highlightedIndex: -1,
    handleSelect: onSelect,
    handleInputChange: () => {},
    handleKeyDown: () => {},
    inputRef: { current: null },
    listRef: { current: null },
  }),
}))
vi.mock("@/hooks/useFilterViews", () => ({
  useFilterViews: () => ({
    data: [{ id: 7, name: "Movies", filters: makeFilters({ status: ["downloading"] }), createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }],
    isLoading: false,
  }),
  useCreateFilterView: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateFilterView: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteFilterView: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/hooks/useTorrentDetailTab", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useTorrentDetailTab")>(),
  useTorrentDetailTab: () => mocks.detailTab,
}))
vi.mock("@/lib/cross-seed-utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cross-seed-utils")>(),
  useLocalCrossSeedMatches: () => mocks.matches,
  isHardlinkManaged: () => false,
}))
vi.mock("./details", () => ({
  GeneralTabHorizontal: () => null,
  CrossSeedTable: ({ onDeleteCurrent, onDeleteMatches }: { onDeleteCurrent: () => void; onDeleteMatches: () => void }) => (
    <>
      <button type="button" onClick={onDeleteCurrent}>open-delete-current</button>
      <button type="button" onClick={onDeleteMatches}>open-delete-matches</button>
    </>
  ),
  PeersTable: ({ onBanPeer }: { onBanPeer: (peer: { key: string; ip: string; port: number }) => void }) => (
    <button type="button" onClick={() => onBanPeer({ key: "198.51.100.10:51413", ip: "198.51.100.10", port: 51413 })}>open-ban-peer</button>
  ),
  TorrentFileTable: () => null,
  TrackerContextMenu: () => null,
  TrackersTable: () => null,
  WebSeedsTable: () => null,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <RouterContextProvider router={router}>
        <QueryClientProvider client={client}>
          <TooltipProvider>{children}</TooltipProvider>
        </QueryClientProvider>
      </RouterContextProvider>
    )
  }
}

function focusedTextField() {
  const active = document.activeElement
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null
}

const sampleProposals: ManualCrossSeedProposalsResponse = {
  packMode: false,
  packEpisodeCount: 0,
  assemblyUnavailableReason: "",
  proposalLimit: 10,
  proposalsTruncated: false,
  sourceName: "Cedar.Harbor.S01E01",
  sourceSize: 1024,
  sourceFileCount: 1,
  defaultTags: ["cross-seed"],
  pinnedCategory: "",
  proposals: [{ hash: "1111111111111111111111111111111111111111", name: "Cedar.Harbor.S01E01", size: 1024, category: "tv", effectiveSavePath: "/data/tv", overlapBytes: 1024, overlapFraction: 1 }],
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  mocks.api.checkTorrentDuplicates.mockResolvedValue({ duplicates: [] })
  mocks.api.getInstancePreferenceView.mockReturnValue(new Promise(() => {}))
  mocks.api.getManualCrossSeedProposals.mockResolvedValue(sampleProposals)
  mocks.api.listCrossSeedRoutes.mockResolvedValue([])
  mocks.api.getInstances.mockResolvedValue([])
  mocks.api.getTorrentCreationTasks.mockResolvedValue([])
  mocks.api.getTorrentFileMediaInfo.mockResolvedValue({
    streams: [{ kind: "General", fields: [{ name: "Format", value: "Matroska" }] }],
    rawJSON: "{\"media\":{\"track\":[]}}",
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("AddTorrentDialog to ManualCrossSeedDialog handoff", () => {
  it.each(["upright", "desktop"] as const)("never stacks two form dialogs on %s, returns to Add Torrent on cancel, and closes both on apply", async (screenKind) => {
    stubPhone(screenKind)
    mocks.api.applyManualCrossSeed.mockResolvedValue({ success: true, results: [] })
    const onOpenChange = vi.fn()
    const file = new File(["x"], "Cedar.Harbor.S01E01.torrent")

    const { rerender } = render(
      <AddTorrentDialog
        instanceId={1}
        open
        onOpenChange={onOpenChange}
        dropPayload={{ type: "file", files: [file] }}
      />,
      { wrapper: createWrapper() }
    )
    rerender(
      <AddTorrentDialog
        instanceId={1}
        open
        onOpenChange={onOpenChange}
        dropPayload={null}
      />
    )

    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(await screen.findByRole("button", { name: "Match manually" }))

    await waitFor(() => expect(screen.getByRole("heading", { name: "Manual cross-seed match" })).toBeTruthy())
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.queryByRole("heading", { name: "Add New Torrent" })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.getByRole("heading", { name: "Add New Torrent" })).toBeTruthy())
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.getByText("Cedar.Harbor.S01E01.torrent")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Match manually" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Manual cross-seed match" })).toBeTruthy())
    const apply = await screen.findByRole("button", { name: "Add cross-seed" })
    await waitFor(() => expect(apply.hasAttribute("disabled")).toBe(false))
    fireEvent.click(apply)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
})

describe("touch auto-focus and desktop focus", () => {
  const TOUCH_MODALS = {
    "Add Torrent": () => <AddTorrentDialog instanceId={1} open onOpenChange={() => {}} dropPayload={{ type: "url", urls: ["magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"] }} />,
    "Manual cross-seed match": () => <ManualCrossSeedDialog instanceId={1} open onOpenChange={() => {}} initialFile={new File(["x"], "a.torrent")} />,
    "Torrent Creator": () => <TorrentCreatorDialog instanceId={1} open onOpenChange={() => {}} />,
    "Create Tag": () => <CreateTagDialog open onOpenChange={() => {}} instanceId={1} />,
    "Create Category": () => <CreateCategoryDialog open onOpenChange={() => {}} instanceId={1} />,
    "Edit Category": () => <EditCategoryDialog open onOpenChange={() => {}} instanceId={1} category={{ name: "movies", savePath: "/data/movies" }} />,
  }

  it.each(Object.keys(TOUCH_MODALS).flatMap(name => (["upright", "tablet"] as const).map(kind => [name, kind] as const)))(
    "%s focuses no text field on a %s touch screen",
    async (name, screenKind) => {
      stubPhone(screenKind)
      render(<>{TOUCH_MODALS[name as keyof typeof TOUCH_MODALS]()}</>, { wrapper: createWrapper() })
      await screen.findByRole("dialog")
      await new Promise(resolve => setTimeout(resolve, 0))

      expect(focusedTextField()).toBeNull()
    }
  )

  it("Torrent Creator focuses sourcePath with a mouse", async () => {
    stubPhone("desktop")
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={() => {}} />, { wrapper: createWrapper() })

    await waitFor(() => expect(document.activeElement?.id).toBe("sourcePath"))
  })
})

describe("pending lock while a mutation runs", () => {
  it("keeps TorrentCreatorDialog open on Cancel and Escape while creating", async () => {
    stubPhone("desktop")
    mocks.api.createTorrent.mockReturnValue(new Promise(() => {}))
    const onOpenChange = vi.fn()
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={onOpenChange} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/show" } })
    fireEvent.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(mocks.api.createTorrent).toHaveBeenCalled())

    const dialog = screen.getByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it("keeps CrossSeedDialog open on Escape while submitting", async () => {
    stubPhone("desktop")
    const onOpenChange = vi.fn()
    const props: CrossSeedDialogProps = {
      open: true,
      onOpenChange,
      torrent: null,
      sourceTorrent: { name: "src", hash: "2222222222222222222222222222222222222222" },
      results: [],
      selectedKeys: new Set(),
      selectionCount: 0,
      isLoading: false,
      isSubmitting: true,
      error: null,
      applyOutcomes: new Map(),
      indexerOptions: [],
      alreadySeededIndexers: [],
      unsupportedIndexers: [],
      gazelleEntries: [],
      selectableGazelleIds: [],
      indexerMode: "all",
      selectedIndexerIds: [],
      indexerNameMap: {},
      onToggleIndexer: () => {},
      onSetAllIndexers: () => {},
      outcomesStale: false,
      onScopeSearch: () => {},
      getResultKey: () => "",
      onToggleSelection: () => {},
      onSelectAll: () => {},
      onClearSelection: () => {},
      onRetry: () => {},
      onClose: () => {},
      onApply: () => {},
      useTag: false,
      onUseTagChange: () => {},
      tagName: "",
      onTagNameChange: () => {},
      startPaused: false,
      onStartPausedChange: () => {},
      hasSearched: false,
    }
    render(<CrossSeedDialog {...props} />, { wrapper: createWrapper() })

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe("extracted Creation Tasks, MediaInfo, and Disc Report", () => {
  it("renders TorrentCreationTasksDialog with instance name, close button, and create handoff", async () => {
    stubPhone("desktop")
    const onCreate = vi.fn()
    render(
      <TorrentCreationTasksDialog
        instanceId={1}
        instanceName="Main"
        open
        onOpenChange={() => {}}
        onCreateTorrent={onCreate}
      />,
      { wrapper: createWrapper() }
    )

    expect(screen.getByRole("heading", { name: "Torrent Creation Tasks — Main" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy()
    fireEvent.click(await screen.findByRole("button", { name: /No torrent creation tasks found/i }))
    expect(onCreate).toHaveBeenCalledTimes(1)
  })

  it("renders TorrentFileMediaInfoDialog with close button and switches tabs", async () => {
    stubPhone("tablet")
    const file: TorrentFile = { index: 0, name: "Show/Episode.mkv", size: 2048, progress: 1, priority: 1, is_seed: false, piece_range: [0, 1], availability: 1 }
    render(
      <TorrentFileMediaInfoDialog open onOpenChange={() => {}} instanceId={1} torrentHash="3333333333333333333333333333333333333333" file={file} />,
      { wrapper: createWrapper() }
    )

    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy()
    expect(await screen.findByText("Matroska")).toBeTruthy()
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Raw JSON" }))
    expect(await screen.findByText(/"track"/)).toBeTruthy()
  })

  it("renders TorrentDiscReportDialog with tabs on a 744 px tablet", () => {
    stubPhone("tablet")
    const current: DiscScanRun = {
      id: 1,
      instanceId: 1,
      torrentHash: "4444444444444444444444444444444444444444",
      discPath: "Set/Disc 1",
      resolvedPath: "/data/Set/Disc 1",
      status: "completed",
      quickSummary: "QUICK",
      forumsBlock: "[b]FORUM[/b]",
      processedBytes: 0,
      totalBytes: 0,
      createdAt: "2026-01-01T00:00:00Z",
    }
    const scans: DiscScans = {
      runsByPath: new Map([[current.discPath, current]]),
      runFor: (discPath: string) => discPath === current.discPath ? current : undefined,
      start: { mutate: vi.fn(), reset: vi.fn(), isError: false, isPending: false, error: null } as unknown as DiscScans["start"],
      cancel: { mutate: vi.fn(), isPending: false } as unknown as DiscScans["cancel"],
    }
    render(<TorrentDiscReportDialog discPath={current.discPath} onClose={() => {}} scans={scans} />, { wrapper: createWrapper() })

    expect(screen.getByRole("tab", { name: "Quick Summary" })).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Forum" })).toBeTruthy()
  })
})

describe("ConfirmDialog semantics for FilterViews, TagCategory, and TorrentDetailsPanel", () => {
  it("opens alertdialog confirmations focusing Cancel for FilterViews delete and TagCategory deletes", async () => {
    stubPhone("upright")
    render(
      <Accordion type="multiple" defaultValue={["views"]}>
        <FilterViewsSection
          selectedFilters={makeFilters({ status: ["downloading"] })}
          onApply={vi.fn()}
          hasActiveFilters
          triggerClassName=""
          contentClassName=""
          itemClassName=""
        />
      </Accordion>,
      { wrapper: createWrapper() }
    )

    await userEvent.click(screen.getByLabelText("View actions"))
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }))
    expect(await screen.findByRole("alertdialog")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
    cleanup()

    render(<DeleteTagDialog open onOpenChange={() => {}} instanceId={1} tag="old" />, { wrapper: createWrapper() })
    expect(screen.getByRole("alertdialog")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
    cleanup()

    render(<DeleteCategoryDialog open onOpenChange={() => {}} instanceId={1} categoryName="old" />, { wrapper: createWrapper() })
    expect(screen.getByRole("alertdialog")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })))
    cleanup()

    render(<DeleteEmptyCategoriesDialog open onOpenChange={() => {}} instanceId={1} categories={{}} />, { wrapper: createWrapper() })
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Remove/i })).toBeNull()
    cleanup()

    render(<DeleteUnusedTagsDialog open onOpenChange={() => {}} instanceId={1} tags={[]} />, { wrapper: createWrapper() })
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Delete/i })).toBeNull()
  })

  it("opens FilterViews save dialog without focusing the input on touch", async () => {
    stubPhone("upright")
    render(
      <Accordion type="multiple" defaultValue={["views"]}>
        <FilterViewsSection
          selectedFilters={makeFilters({ status: ["downloading"] })}
          onApply={vi.fn()}
          hasActiveFilters
          triggerClassName=""
          contentClassName=""
          itemClassName=""
        />
      </Accordion>,
      { wrapper: createWrapper() }
    )

    await userEvent.click(screen.getByRole("button", { name: /Save current filters/i }))
    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("renders Ban Peer and Add Peers sub-dialogs through ConfirmDialog and ResponsiveDialog", async () => {
    stubPhone("tablet")
    const torrent = makeTorrent({ hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "Example.Show.S01" })
    render(
      <TorrentDetailsPanel instanceId={1} torrent={torrent} initialTab="peers" layout="horizontal" />,
      { wrapper: createWrapper() }
    )

    fireEvent.click(await screen.findByRole("button", { name: "Add Peers" }))
    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    fireEvent.click(screen.getByRole("button", { name: "open-ban-peer" }))
    expect(await screen.findByRole("alertdialog")).toBeTruthy()
  })
})
