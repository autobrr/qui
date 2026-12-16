/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "@/i18n"
import { _resetClientSettingsForTests, createDisplayProfile, markClientSettingsUnavailable, pickDisplayProfile } from "@/lib/client-settings"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { StreamStatus } from "@/hooks/torrent-table/useStreamStatus"
import type { ServerState } from "@/types"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveStatusBarTier } from "../status-bar-tier"
import { TorrentTableStatusBar, type TorrentTableStatusBarProps } from "../TorrentTableStatusBar"

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
    i18n: { resolvedLanguage: "en", language: "en" },
  }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}))

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...props}>{children}</a>
  ),
}))

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  private callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    FakeResizeObserver.instances.push(this)
  }

  observe() {}
  unobserve() {}
  disconnect() {}

  static triggerAll() {
    for (const instance of FakeResizeObserver.instances) {
      instance.callback([], instance as unknown as ResizeObserver)
    }
  }
}

let measuredWidth = 1280

function setBarWidth(width: number) {
  measuredWidth = width
  act(() => {
    FakeResizeObserver.triggerAll()
  })
}

const CONNECTED_STREAM: StreamStatus = {
  tone: "success",
  label: "",
  message: null,
  secondary: null,
  dataAge: null,
  animate: false,
  dotOnly: false,
}

const DEFAULT_SERVER_STATE: ServerState = {
  connection_status: "connected",
  dl_info_data: 0,
  dl_info_speed: 0,
  up_info_data: 14_001_593_385,
  up_info_speed: 2_464_153,
  free_space_on_disk: 18_043_000_000_000,
  last_external_address_v4: "203.0.113.42",
  last_external_address_v6: "2001:db8::42",
  use_alt_speed_limits: false,
} as ServerState

function makeProps(overrides: Partial<TorrentTableStatusBarProps> = {}): TorrentTableStatusBarProps {
  return {
    streamStatus: CONNECTED_STREAM,
    effectiveSelectionCount: 0,
    isAllSelected: false,
    excludedCount: 0,
    selectedTotalSize: 0,
    selectedFormattedSize: "",
    isMac: true,
    isLoading: false,
    isCachedData: false,
    isStaleData: false,
    loadedCount: 2306,
    totalCount: 6192,
    hasLoadedAll: false,
    safeLoadedRows: 100,
    rowCount: 2306,
    emptyStateMessage: "No torrents",
    showsPreviousScope: false,
    isLoadingMore: false,
    copyGroupsReady: undefined,
    footerSpeeds: {
      downloadSpeed: 0,
      downloadData: 0,
      uploadSpeed: 2_464_153,
      uploadData: 14_001_593_385,
    },
    speedUnit: "bytes",
    onSpeedUnitChange: vi.fn(),
    isAllInstancesView: false,
    isAltSpeedKnown: true,
    altSpeedEnabled: false,
    isTogglingAltSpeed: false,
    onToggleAltSpeedLimits: vi.fn(),
    reannounceEnabled: true,
    onOpenReannounceSettings: vi.fn(),
    desktopViewMode: "dense",
    onCycleViewMode: vi.fn(),
    onSelectViewMode: vi.fn(),
    incognitoMode: false,
    onIncognitoModeChange: vi.fn(),
    effectiveServerState: DEFAULT_SERVER_STATE,
    listenPort: 51413,
    ...overrides,
  }
}

function renderStatusBar(overrides: Partial<TorrentTableStatusBarProps> = {}) {
  const props = makeProps(overrides)
  const view = render(
    <TooltipProvider>
      <TorrentTableStatusBar {...props} />
    </TooltipProvider>
  )
  return { ...view, props }
}

describe("resolveStatusBarTier", () => {
  it("maps container widths to the four single-row tiers", () => {
    expect(resolveStatusBarTier(1280)).toBe("wide")
    expect(resolveStatusBarTier(1120)).toBe("wide")
    expect(resolveStatusBarTier(1119)).toBe("medium")
    expect(resolveStatusBarTier(940)).toBe("medium")
    expect(resolveStatusBarTier(820)).toBe("medium")
    expect(resolveStatusBarTier(819)).toBe("narrow")
    expect(resolveStatusBarTier(480)).toBe("narrow")
    expect(resolveStatusBarTier(479)).toBe("floor")
    expect(resolveStatusBarTier(400)).toBe("floor")
  })
})

describe("TorrentTableStatusBar", () => {
  const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect

  beforeEach(() => {
    localStorage.clear()
    _resetClientSettingsForTests()
    markClientSettingsUnavailable()
    const laptop = createDisplayProfile("Laptop")
    pickDisplayProfile(laptop)
    FakeResizeObserver.instances = []
    measuredWidth = 1280
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
    HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      if (this.hasAttribute("data-status-bar-tier")) {
        return {
          width: measuredWidth,
          height: 32,
          top: 600,
          bottom: 632,
          left: 0,
          right: measuredWidth,
          x: 0,
          y: 600,
          toJSON: () => {},
        } as DOMRect
      }
      return originalGetBoundingClientRect.call(this)
    }
  })

  afterEach(() => {
    cleanup()
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect
    vi.unstubAllGlobals()
  })

  it("wires inline controls and shows full telemetry with no overflow trigger at wide widths", () => {
    const { container, props } = renderStatusBar()

    expect(container.querySelector("[data-status-bar-tier]")?.getAttribute("data-status-bar-tier")).toBe("wide")
    expect(screen.getByText(/statusBar\.torrentsLoaded/)).toBeTruthy()
    expect(screen.getByRole("button", { name: /displayProfiles\.chipAriaLabel/ }).textContent).toBe("Laptop")
    expect(screen.getByLabelText("statusBar.external IPv4")).toBeTruthy()
    expect(screen.getByLabelText("statusBar.external IPv6")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "statusBar.moreControls" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "statusBar.switchToBits" }))
    expect(props.onSpeedUnitChange).toHaveBeenCalledWith("bits")

    fireEvent.click(screen.getByRole("button", { name: "statusBar.enableAltSpeed" }))
    expect(props.onToggleAltSpeedLimits).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "statusBar.reannounceEnabled" }))
    expect(props.onOpenReannounceSettings).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: /statusBar\.viewModeAriaLabel/ }))
    expect(props.onCycleViewMode).toHaveBeenCalledTimes(1)

    const incognitoButton = screen.getByRole("button", { name: "statusBar.incognitoOff" })
    expect(incognitoButton.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(incognitoButton)
    expect(props.onIncognitoModeChange).toHaveBeenCalledWith(true)
  })

  it("keeps inline controls working at medium width and reveals collapsed telemetry in overflow", () => {
    const { container, props } = renderStatusBar({ incognitoMode: true })
    setBarWidth(940)

    expect(container.querySelector("[data-status-bar-tier]")?.getAttribute("data-status-bar-tier")).toBe("medium")
    expect(screen.getByText(/statusBar\.torrentsLoaded/)).toBeTruthy()
    expect(screen.getByRole("button", { name: /displayProfiles\.chipAriaLabel/ }).textContent).toBe("")
    expect(screen.queryByLabelText("statusBar.external IPv4")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "statusBar.switchToBits" }))
    expect(props.onSpeedUnitChange).toHaveBeenCalledWith("bits")

    fireEvent.click(screen.getByRole("button", { name: /statusBar\.viewModeAriaLabel/ }))
    expect(props.onCycleViewMode).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "statusBar.incognitoOn" }))
    expect(props.onIncognitoModeChange).toHaveBeenCalledWith(false)

    fireEvent.click(screen.getByRole("button", { name: "statusBar.moreControls" }))
    expect(screen.getByText("statusBar.sessionDownload")).toBeTruthy()
    expect(screen.getByText("statusBar.sessionUpload")).toBeTruthy()
    expect(screen.getByText("203.0.113.42").style.filter).toBe("blur(4px)")
    expect(screen.queryByRole("button", { name: "statusBar.viewModes.table" })).toBeNull()
  })

  it("moves secondary controls into the overflow popover at narrow widths and supports segmented view mode", () => {
    measuredWidth = 660
    const { props } = renderStatusBar({ incognitoMode: true })

    expect(screen.getByText(/statusBar\.loadedRatio/)).toBeTruthy()
    expect(screen.getByRole("button", { name: /displayProfiles\.chipAriaLabel/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: "statusBar.incognitoOn" }).getAttribute("aria-pressed")).toBe("true")
    expect(screen.queryByRole("button", { name: "statusBar.switchToBits" })).toBeNull()
    expect(screen.queryByRole("button", { name: /statusBar\.viewModeAriaLabel/ })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "statusBar.moreControls" }))

    const tableButton = screen.getByRole("button", { name: "statusBar.viewModes.table" })
    const denseButton = screen.getByRole("button", { name: "statusBar.viewModes.dense" })
    expect(denseButton.getAttribute("aria-pressed")).toBe("true")
    expect(tableButton.getAttribute("aria-pressed")).toBe("false")

    fireEvent.click(denseButton)
    expect(props.onSelectViewMode).not.toHaveBeenCalled()

    fireEvent.click(tableButton)
    expect(props.onSelectViewMode).toHaveBeenCalledWith("normal")

    fireEvent.click(screen.getByRole("button", { name: "statusBar.switchToBits" }))
    expect(props.onSpeedUnitChange).toHaveBeenCalledWith("bits")

    const ipNode = screen.getByText("203.0.113.42")
    expect(ipNode.style.filter).toBe("blur(4px)")
  })

  it("moves speeds and alt-speed into the overflow popover at the 400px split-screen floor", () => {
    measuredWidth = 400
    const { props } = renderStatusBar()

    expect(screen.getByText(/statusBar\.loadedRatio/)).toBeTruthy()
    expect(screen.getByRole("button", { name: /displayProfiles\.chipAriaLabel/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: "statusBar.incognitoOff" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "statusBar.enableAltSpeed" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "statusBar.moreControls" }))

    expect(screen.getByText("statusBar.sessionDownload")).toBeTruthy()
    expect(screen.getByText("statusBar.sessionUpload")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "statusBar.enableAltSpeed" }))
    expect(props.onToggleAltSpeedLimits).toHaveBeenCalledTimes(1)
  })

  it("shows unknown instead of off for alt-speed in the overflow popover before status loads", () => {
    measuredWidth = 400
    renderStatusBar({ isAltSpeedKnown: false, altSpeedEnabled: false })

    fireEvent.click(screen.getByRole("button", { name: "statusBar.moreControls" }))

    const altButton = screen.getByRole("button", { name: "statusBar.altSpeedUnknown" })
    expect(altButton.textContent).toBe("common:status.unknown")
    expect(altButton.getAttribute("aria-pressed")).toBeNull()
  })

  it("reacts to live container resizes and handles degraded stream, selection, and copy grouping states", () => {
    measuredWidth = 1240
    const { container } = renderStatusBar({
      streamStatus: {
        tone: "warning",
        label: "Live updates paused",
        message: "Waiting for server",
        secondary: null,
        dataAge: "2m ago",
        animate: false,
        dotOnly: false,
      },
      effectiveSelectionCount: 12,
      selectedTotalSize: 48_000_000_000,
      selectedFormattedSize: "44.7 GiB",
      copyGroupsReady: false,
    })

    expect(screen.getByText("Live updates paused")).toBeTruthy()
    expect(screen.getByText(/2m ago/)).toBeTruthy()
    expect(screen.getByText("statusBar.selectionShortcuts")).toBeTruthy()
    expect(container.textContent).toContain("copyGroups.grouping")

    setBarWidth(660)

    expect(container.querySelector("[data-status-bar-tier]")?.getAttribute("data-status-bar-tier")).toBe("narrow")
    expect(screen.getByText("Live updates paused")).toBeTruthy()
    expect(screen.queryByText(/2m ago/)).toBeNull()
    expect(screen.queryByText("statusBar.selectionShortcuts")).toBeNull()
    expect(container.textContent).toContain("copyGroups.grouping")
  })
})
