/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { EditTrackerDialog, RenameTorrentDialog, RenameTorrentFileDialog, RenameTorrentFolderDialog, SetCategoryDialog, SetCommentDialog, SetLocationDialog, ShareLimitDialog, SpeedLimitsDialog, TagEditorDialog } from "@/components/torrents/TorrentDialogs"
import { TooltipProvider } from "@/components/ui/tooltip"
import { makeTorrent } from "@/test/mockTorrent"
import { stubPhone } from "@/test/stubPhone"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

const translation = vi.hoisted(() => ({ t: (key: string) => key }))
vi.mock("react-i18next", () => ({
  useTranslation: () => translation,
}))
vi.mock("@/lib/api", () => ({ api: { getTorrentField: vi.fn(() => new Promise(() => {})) } }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
}))
vi.mock("@/hooks/usePathAutocomplete", () => ({
  usePathAutocomplete: (onSelect: (path: string) => void) => ({ suggestions: [], isLoading: false, handleSelect: onSelect }),
}))

function withQueryClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

const FIELD_DIALOGS = {
  "Set location": () => <SetLocationDialog open onOpenChange={() => {}} hashCount={1} onConfirm={() => {}} initialLocation="/srv/data" />,
  "Rename torrent": () => <RenameTorrentDialog open onOpenChange={() => {}} currentName="Example.Release" onConfirm={() => {}} />,
  "Comment": () => <SetCommentDialog open onOpenChange={() => {}} hashCount={2} instanceId={1} onConfirm={() => {}} />,
  "Rename file": () => <RenameTorrentFileDialog open onOpenChange={() => {}} files={[{ name: "dir/file.mkv" }]} onConfirm={() => {}} initialPath="dir/file.mkv" />,
  "Rename folder": () => <RenameTorrentFolderDialog open onOpenChange={() => {}} folders={[{ name: "dir/sub" }]} onConfirm={() => {}} initialPath="dir/sub" />,
}

const OTHER_DIALOGS = {
  "Edit tracker": () => <EditTrackerDialog open onOpenChange={() => {}} instanceId={1} tracker="tracker.example.invalid" trackerURLs={["https://tracker.example.invalid/announce"]} selectedHashes={["hash-1"]} onConfirm={() => {}} />,
  "Tag editor": () => <TagEditorDialog open onOpenChange={() => {}} availableTags={["one"]} selectedTorrents={[makeTorrent({ hash: "hash-1", tags: "one" })]} hashCount={1} onConfirm={() => {}} />,
  "Set category": () => <SetCategoryDialog open onOpenChange={() => {}} availableCategories={Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`c${index}`, { name: `c${index}`, savePath: "" }]))} hashCount={1} onConfirm={() => {}} />,
  "Share limits": () => <ShareLimitDialog open onOpenChange={() => {}} hashCount={1} torrents={[]} onConfirm={() => {}} instanceIds={[1]} />,
  "Speed limits": () => <SpeedLimitsDialog open onOpenChange={() => {}} hashCount={1} torrents={[]} onConfirm={() => {}} />,
}

const LOCKED_DIALOGS = {
  "Set location": (onOpenChange: (open: boolean) => void) => <SetLocationDialog open onOpenChange={onOpenChange} hashCount={1} onConfirm={() => {}} initialLocation="/srv/data" isPending />,
  "Rename file": (onOpenChange: (open: boolean) => void) => <RenameTorrentFileDialog open onOpenChange={onOpenChange} files={[{ name: "dir/file.mkv" }]} onConfirm={() => {}} initialPath="dir/file.mkv" isPending />,
  "Rename folder": (onOpenChange: (open: boolean) => void) => <RenameTorrentFolderDialog open onOpenChange={onOpenChange} folders={[{ name: "dir/sub" }]} onConfirm={() => {}} initialPath="dir/sub" isPending />,
  "Edit tracker": (onOpenChange: (open: boolean) => void) => <EditTrackerDialog open onOpenChange={onOpenChange} instanceId={1} tracker="tracker.example.invalid" trackerURLs={["https://tracker.example.invalid/announce"]} selectedHashes={["hash-1"]} onConfirm={() => {}} isPending />,
}

describe("a dialog while its change runs", () => {
  it.each(Object.keys(LOCKED_DIALOGS))("%s stays open on Cancel and Escape", async (name) => {
    stubPhone("desktop")
    const onOpenChange = vi.fn()
    render(<>{LOCKED_DIALOGS[name as keyof typeof LOCKED_DIALOGS](onOpenChange)}</>, { wrapper: withQueryClient() })
    const dialog = await screen.findByRole(name === "Edit tracker" ? "alertdialog" : "dialog")

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }))
    fireEvent.keyDown(dialog, { key: "Escape" })

    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

function focusedTextField() {
  const active = document.activeElement
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null
}

describe("the keyboard on open", () => {
  it.each(Object.keys({ ...FIELD_DIALOGS, ...OTHER_DIALOGS }).flatMap(name => (["upright", "tablet"] as const).map(screenKind => [name, screenKind] as const)))(
    "%s focuses no text field on a %s touch screen",
    async (name, screenKind) => {
      stubPhone(screenKind)
      const dialogs: Record<string, () => ReactNode> = { ...FIELD_DIALOGS, ...OTHER_DIALOGS }
      render(<>{dialogs[name]()}</>, { wrapper: withQueryClient() })
      await screen.findByRole(name === "Edit tracker" ? "alertdialog" : "dialog")
      await new Promise(resolve => setTimeout(resolve, 0))

      expect(focusedTextField()).toBeNull()
    }
  )

  it.each(Object.keys(FIELD_DIALOGS))("%s focuses its field with a mouse", async (name) => {
    stubPhone("desktop")
    render(<>{FIELD_DIALOGS[name as keyof typeof FIELD_DIALOGS]()}</>, { wrapper: withQueryClient() })

    await waitFor(() => expect(focusedTextField()).not.toBeNull())
  })
})
