/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  listBlocklist: vi.fn(),
  idle: { data: undefined },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, opts?: { count?: number }) => `${key}:${opts?.count}` }),
}))
vi.mock("@/lib/api", () => ({ api: { listCrossSeedBlocklist: mocks.listBlocklist } }))
vi.mock("@/hooks/useCrossSeedSettings", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useCrossSeedSettings")>(),
  useCrossSeedStatus: () => mocks.idle,
  useCrossSeedSearchStatus: () => mocks.idle,
  useCrossSeedSearchSettings: () => mocks.idle,
}))
vi.mock("@/hooks/useDirScan", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useDirScan")>(),
  useDirScanSettings: () => mocks.idle,
  useDirScanRunning: () => false,
}))

import { useCrossSeedSectionStatus } from "@/components/cross-seed/SectionStatus"

function BlocklistMark() {
  const status = useCrossSeedSectionStatus(undefined)
  return <div data-testid="mark">{status("blocklist")}</div>
}

function renderMark() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <BlocklistMark />
    </QueryClientProvider>
  )
  return client
}

describe("the Blocklist entry of the Cross-Seed menu", () => {
  it("shows how many torrents are blocked on every instance together", async () => {
    mocks.listBlocklist.mockResolvedValue([
      { instanceId: 1, infoHash: "a".repeat(40), createdAt: "2026-11-28T19:59:57Z" },
      { instanceId: 1, infoHash: "b".repeat(40), createdAt: "2026-11-28T19:59:57Z" },
      { instanceId: 2, infoHash: "a".repeat(40), createdAt: "2026-11-28T19:59:57Z" },
    ])
    renderMark()

    await waitFor(() => expect(screen.getByTestId("mark").textContent).toBe("nav.blocked:3"))
  })

  it("shows no count while nothing is blocked", async () => {
    mocks.listBlocklist.mockResolvedValue([])
    const client = renderMark()

    await waitFor(() => expect(client.getQueryData(["cross-seed", "blocklist"])).toEqual([]))
    expect(screen.getByTestId("mark").textContent).toBe("")
  })
})
