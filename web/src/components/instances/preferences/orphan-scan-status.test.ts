/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { OrphanScanRun } from "@/types"

import { getOrphanScanStatusBadge } from "./orphan-scan-status"

const t = (key: string) => key.replace("preferences.orphanScanOverview.", "")
const run = (overrides: Partial<OrphanScanRun>) => ({ status: "completed", filesFound: 1, ...overrides }) as OrphanScanRun

describe("getOrphanScanStatusBadge", () => {
  it.each([
    [{ status: "pending" }, "info", "statusStarting"],
    [{ status: "scanning" }, "info", "statusScanning"],
    [{ status: "deleting" }, "info", "statusDeleting"],
    [{ status: "preview_ready" }, "warning", "statusReadyForReview"],
    [{ status: "completed" }, "success", "statusCompleted"],
    [{ status: "failed" }, "destructive", "statusFailed"],
    [{ status: "canceled" }, "outline", "statusCanceled"],
    [{ status: "completed", filesFound: 0 }, "outline", "statusClean"],
    [{ status: "preview_ready", partial: true }, "warning", "statusPartial"],
  ] as const)("shows %o as a %s badge", (overrides, variant, label) => {
    expect(getOrphanScanStatusBadge(run(overrides), t)).toEqual({ variant, label })
  })
})
