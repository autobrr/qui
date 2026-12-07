/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TransferChoices, TransferRequest } from "@/lib/transfers-api"
import type { TransferAfter, TransferWayChoice } from "@/types"

export interface TransferFormValue {
  targetInstanceId: number | null
  savePath: string
  savePathFromSource: boolean
  category: string
  categoryFromSource: boolean
  tags: string
  tagsFromSource: boolean
  moveCrossSeeds: boolean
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
  moveCrossSeeds: true,
  after: "removeWithFiles",
  leaveStopped: false,
  way: "auto",
}

export const emptyTransferChoices: Omit<TransferChoices, "sourceInstanceId" | "targetInstanceId"> = {
  savePath: "",
  savePathFromSource: false,
  category: "",
  categoryFromSource: false,
  tags: [],
  tagsFromSource: false,
  leaveCrossSeeds: false,
  after: "removeWithFiles",
  leaveStopped: false,
  way: "auto",
}

export function transferRequestOf(value: TransferFormValue, sourceInstanceId: number, hash: string): TransferRequest | null {
  const choices = transferChoicesOf(value, sourceInstanceId)
  return choices && { ...choices, hash }
}

export function transferChoicesOf(value: TransferFormValue, sourceInstanceId: number): TransferChoices | null {
  if (value.targetInstanceId === null) return null
  return {
    sourceInstanceId,
    targetInstanceId: value.targetInstanceId,
    savePath: value.savePath.trim(),
    savePathFromSource: value.savePathFromSource,
    category: value.categoryFromSource ? "" : value.category,
    categoryFromSource: value.categoryFromSource,
    tags: value.tags.split(",").map(tag => tag.trim()).filter(Boolean),
    tagsFromSource: value.tagsFromSource,
    leaveCrossSeeds: !value.moveCrossSeeds,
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
    !value.moveCrossSeeds,
  ].filter(Boolean).length
}
