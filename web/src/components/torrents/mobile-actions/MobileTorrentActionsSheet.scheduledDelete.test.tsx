/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, waitFor, within } from "@testing-library/react"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { canRunBulkAction } from "../bulk-actions/bulk-action-availability"
import { _resetClientSettingsForTests, markClientSettingsUnavailable } from "@/lib/client-settings"
import type { BulkActionCanRun } from "@/lib/bulk-actions"
import type { ActionTarget } from "@/lib/torrent-selection"
import { makeTorrent } from "@/test/mockTorrent"
import { MobileTorrentActionsSheet } from "./MobileTorrentActionsSheet"

const schedule = { seeding_time_seconds: 7 * 86400, ratio: 1, delete_files: false }
const scheduledA = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef61", name: "Alpha", scheduled_delete: schedule })
const scheduledB = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef62", name: "Beta", scheduled_delete: schedule })
const unscheduled = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef63", name: "Gamma" })

function renderSheet(options: {
  torrents: ReturnType<typeof makeTorrent>[]
  scheduledDelete: boolean
}) {
  const actionTarget: ActionTarget = {
    kind: "ticks",
    hashes: options.torrents.map(t => t.hash),
    count: options.torrents.length,
    previewTorrents: options.torrents,
  }
  const canRunBulkActionFn: BulkActionCanRun = (id, target) => canRunBulkAction(id, target, {
    instanceId: 1,
    isSwitching: false,
    scheduledDelete: options.scheduledDelete,
    pending: { setLocation: false, export: false },
  })
  const onPickBulkAction = vi.fn()
  const onOpenChange = vi.fn()
  function Harness() {
    const [open, setOpen] = useState(true)
    return (
      <MobileTorrentActionsSheet
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next)
          setOpen(next)
        }}
        actionTarget={actionTarget}
        canRunBulkAction={canRunBulkActionFn}
        isAllSelected={false}
        effectiveSelectionCount={options.torrents.length}
        selectedTorrents={options.torrents}
        singleSelectedTorrent={options.torrents.length === 1 ? options.torrents[0] : null}
        stateUnknownForSelection={false}
        canFilterCrossSeeds={false}
        isFilteringCrossSeeds={false}
        onFilterCrossSeeds={() => {}}
        canCrossSeedSearch={false}
        isCrossSeedSearching={false}
        onPickBulkAction={onPickBulkAction}
        instanceId={1}
      />
    )
  }
  const view = render(<Harness />)
  return { dialog: within(view.getByRole("dialog")), onPickBulkAction, onOpenChange }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  markClientSettingsUnavailable()
})

describe("MobileTorrentActionsSheet Cancel scheduled delete", () => {
  it("hides Cancel scheduled delete while the Experimental feature is off", () => {
    const { dialog } = renderSheet({ torrents: [scheduledA], scheduledDelete: false })
    expect(dialog.queryByRole("button", { name: /^Cancel scheduled delete/ })).toBeNull()
  })

  it("hides Cancel scheduled delete when no selected torrent has a schedule", () => {
    const { dialog } = renderSheet({ torrents: [unscheduled], scheduledDelete: true })
    expect(dialog.queryByRole("button", { name: /^Cancel scheduled delete/ })).toBeNull()
  })

  it("shows Cancel scheduled delete beside Delete and picks the cancel action", async () => {
    const { dialog, onPickBulkAction } = renderSheet({ torrents: [scheduledA], scheduledDelete: true })
    const button = dialog.getByRole("button", { name: "Cancel scheduled delete" })
    fireEvent.click(button)
    await waitFor(() => expect(onPickBulkAction).toHaveBeenCalledWith("torrent.cancel-scheduled-delete"))
  })

  it("shows the count of scheduled torrents on a mixed selection", () => {
    const { dialog } = renderSheet({ torrents: [scheduledA, unscheduled, scheduledB], scheduledDelete: true })
    expect(dialog.getByRole("button", { name: "Cancel scheduled delete (2)" })).toBeTruthy()
  })
})
