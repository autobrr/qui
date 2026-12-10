/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"

import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import type { ScheduledDeleteRow } from "@/types"
import { useDeleteLater } from "./useDeleteLater"

const saved: ScheduledDeleteRow = { seeding_time_seconds: 7 * 86400, ratio: 2, delete_files: false, block_cross_seeds: true }

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

describe("useDeleteLater", () => {
  it("keeps the saved schedule as the owner of the choices while open, even when the schedule goes away", () => {
    const { result, rerender } = renderHook(({ schedule }) => useDeleteLater(true, schedule), {
      initialProps: { schedule: saved as ScheduledDeleteRow | undefined },
    })
    act(() => result.current.setDeleteFiles(true))

    rerender({ schedule: undefined })

    expect(result.current.hasSharedSchedule).toBe(true)
    expect([result.current.deleteFiles, result.current.blockCrossSeeds]).toEqual([true, true])
  })

  it("leaves the choices to the dialog when a schedule appears while open", () => {
    const { result, rerender } = renderHook(({ schedule }) => useDeleteLater(true, schedule), {
      initialProps: { schedule: undefined as ScheduledDeleteRow | undefined },
    })

    rerender({ schedule: saved })

    expect(result.current.hasSharedSchedule).toBe(false)
  })
})
