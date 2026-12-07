/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TransferRequest } from "@/lib/transfers-api"
import type { TransferAfter, TransferWayChoice } from "@/types"

export interface TransferFormValue {
  targetInstanceId: number | null
  savePath: string
  savePathFromSource: boolean
  category: string
  categoryFromSource: boolean
  tags: string
  tagsFromSource: boolean
  after: TransferAfter
  leaveStopped: boolean
  way: TransferWayChoice
}

export const emptyTransferForm: TransferFormValue = {
  targetInstanceId: null,
  savePath: "",
  savePathFromSource: false,
  category: "",
  categoryFromSource: true,
  tags: "",
  tagsFromSource: true,
  after: "removeWithFiles",
  leaveStopped: false,
  way: "auto",
}

export function transferRequestOf(value: TransferFormValue, sourceInstanceId: number, hash: string): TransferRequest | null {
  if (value.targetInstanceId === null) return null
  return {
    sourceInstanceId,
    hash,
    targetInstanceId: value.targetInstanceId,
    savePath: value.savePath.trim(),
    savePathFromSource: value.savePathFromSource,
    category: value.categoryFromSource ? "" : value.category,
    categoryFromSource: value.categoryFromSource,
    tags: value.tags.split(",").map(tag => tag.trim()).filter(Boolean),
    tagsFromSource: value.tagsFromSource,
    after: value.after,
    leaveStopped: value.leaveStopped,
    way: value.way,
  }
}

export function countChangedOptions(value: TransferFormValue): number {
  return [
    value.savePath.trim() !== "" || value.savePathFromSource,
    !value.categoryFromSource,
    value.tags.trim() !== "" || !value.tagsFromSource,
    value.way !== "auto",
    value.leaveStopped,
  ].filter(Boolean).length
}
