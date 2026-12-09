/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import type { AnchorHTMLAttributes, ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { DashboardInstanceStats } from "@/lib/dashboard-overview"
import { stubPhone } from "@/test/stubPhone"
import type { InstanceResponse, ServerState } from "@/types"

import { InstanceList } from "./InstanceList"

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...props} onClick={(event) => { event.preventDefault(); props.onClick?.(event) }}>{children}</a>
  ),
}))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [false, () => {}] as const }))

const GiB = 1024 ** 3

const sampleInstance: DashboardInstanceStats = {
  instance: {
    id: 1,
    name: "Seedbox Alpha",
    host: "http://qbit-1.example.test:8080",
    isActive: true,
    connected: true,
    hasDecryptionError: false,
    connectionStatus: "connected",
    sortOrder: 1,
  } as InstanceResponse,
  stats: {
    total: 10,
    downloading: 1,
    seeding: 9,
    paused: 0,
    error: 0,
    totalUploadSpeed: 2048,
    totalDownloadSpeed: 1024,
    totalSize: 100 * GiB,
    totalSeedingSize: 90 * GiB,
    uniqueSize: 80 * GiB,
    uniqueSeedingSize: 70 * GiB,
  },
  serverState: {
    connection_status: "connected",
    free_space_on_disk: 500 * GiB,
    total_peer_connections: 12,
    last_external_address_v4: "203.0.113.7",
  } as ServerState,
  torrentCounts: { status: { active: 3 }, categories: {}, tags: {}, trackers: {}, total: 10 },
  appInfo: { version: "v5.1.0" } as DashboardInstanceStats["appInfo"],
  altSpeedEnabled: false,
  isLoading: false,
  error: null,
  streamConnected: true,
  streamError: null,
  hasLiveDashboardStatsPayload: true,
  isDashboardStatsFallbackActive: false,
  cacheMetadata: null,
  instanceMeta: null,
  disk: null,
}

describe("InstanceList details panel", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
  ] as const)("on a %s screen, opens Dashboard instance details as a %s with a close button", async (screenKind, expected) => {
    stubPhone(screenKind)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <InstanceList statsData={[sampleInstance]} layerOf={new Map([[1, 0]])} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    fireEvent.click(screen.getByRole("button", { name: /Seedbox Alpha/ }))

    const panel = await screen.findByRole("dialog", { name: /Seedbox Alpha/ })
    expect(panel.hasAttribute("data-vaul-drawer")).toBe(expected === "drawer")
    if (expected === "dialog") expect(panel.getAttribute("data-slot")).toBe("dialog-content")
    expect(screen.getByRole("button", { name: "Close" })).not.toBeNull()
  })
})
