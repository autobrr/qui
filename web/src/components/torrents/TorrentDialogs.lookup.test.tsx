/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SetLocationDialog } from "@/components/torrents/TorrentDialogs"
import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

const translation = vi.hoisted(() => ({ t: (key: string) => key }))
vi.mock("react-i18next", () => ({
  useTranslation: () => translation,
}))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [false, () => {}] }))
const api = vi.hoisted(() => ({ getDirectoryContent: vi.fn<(instanceId: number, path: string, mode: string, signal?: AbortSignal) => Promise<string[]>>(async () => []) }))
vi.mock("@/lib/api", () => ({ api }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

describe("SetLocationDialog folder lookup", () => {
  it("asks no instance for folders while closed, even after the selection is gone", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const dialog = (open: boolean, instanceId: number) => (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <SetLocationDialog
            open={open}
            onOpenChange={() => {}}
            hashCount={1}
            onConfirm={() => {}}
            initialLocation="/srv/data/"
            instanceId={instanceId}
            capabilities={{ supportsPathAutocomplete: true } as never}
          />
        </TooltipProvider>
      </QueryClientProvider>
    )

    const view = render(dialog(true, 1))
    await waitFor(() => expect(api.getDirectoryContent).toHaveBeenCalledTimes(1))

    view.rerender(dialog(false, 1))
    view.rerender(dialog(false, -1))
    view.rerender(dialog(true, 2))
    await waitFor(() => expect(api.getDirectoryContent).toHaveBeenLastCalledWith(2, "/srv/data/", "dirs", expect.anything()))

    expect(api.getDirectoryContent.mock.calls.map(([instanceId]) => instanceId)).toEqual([1, 2])
  })
})
