/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { propertiesFromRow } from "@/hooks/useTorrentDetailTab"
import { makeTorrent } from "@/test/mockTorrent"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { MobileGeneralTab } from "./MobileGeneralTab"
import "@/i18n"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatTimestamp: () => "formatted-date" }),
}))

const QUEUE_OFF = { enabled: false, maxActiveDownloads: 0, maxActiveUploads: 0, maxActiveTorrents: 0 }

function renderTab(pending: boolean, rowTells = false) {
  const torrent = makeTorrent({ hash: "abc123", progress: 1, state: "uploading" })
  return render(
    <TooltipProvider>
      <MobileGeneralTab
        torrent={torrent}
        properties={propertiesFromRow(torrent)}
        pending={pending}
        commentPending={pending && !rowTells}
        createdByPending={pending && !rowTells}
        error={null}
        onRetry={() => {}}
        speedUnit="bytes"
        queueLimits={QUEUE_OFF}
        qbittorrentId="abc123"
      />
    </TooltipProvider>
  )
}

describe("MobileGeneralTab", () => {
  it("holds the creator, comment and creation date rows while the details load", () => {
    renderTab(true)

    expect(screen.getByText("detailsPanel.labels.createdBy")).toBeTruthy()
    expect(screen.getByText("detailsPanel.labels.comment")).toBeTruthy()
    expect(screen.getByText("detailsPanel.labels.created")).toBeTruthy()
  })

  it("holds no creator and no comment row while the details load when the list row already tells that it has none", () => {
    renderTab(true, true)

    expect(screen.queryByText("detailsPanel.labels.createdBy")).toBeNull()
    expect(screen.queryByText("detailsPanel.labels.comment")).toBeNull()
    expect(screen.getByText("detailsPanel.labels.created")).toBeTruthy()
  })

  it("hides the creator, comment and creation date rows once the details hold none", () => {
    renderTab(false)

    expect(screen.queryByText("detailsPanel.labels.createdBy")).toBeNull()
    expect(screen.queryByText("detailsPanel.labels.comment")).toBeNull()
    expect(screen.queryByText("detailsPanel.labels.created")).toBeNull()
  })
})
