/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TransferChoices, TransferDefaults, TransferRequest } from "@/lib/transfers-api"
import type { InstanceResponse, SavePath, TorrentTags, TransferAfter, TransferWayChoice } from "@/types"

export interface TransferFormValue {
  targetInstanceId: number | null
  savePath: SavePath
  savePathFromSource: boolean
  category: string
  categoryFromSource: boolean
  tags: TorrentTags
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

export function transferFormOf(defaults: TransferDefaults, targets: readonly InstanceResponse[] | undefined): TransferFormValue {
  const target = defaults.targetInstanceId
  return {
    targetInstanceId: target !== null && targets?.some(instance => instance.id === target) ? target : null,
    savePath: defaults.savePath,
    savePathFromSource: defaults.savePathFromSource,
    category: defaults.category,
    categoryFromSource: defaults.categoryFromSource,
    tags: defaults.tags.join(", "),
    tagsFromSource: defaults.tagsFromSource,
    moveCrossSeeds: !defaults.leaveCrossSeeds,
    after: defaults.after,
    leaveStopped: defaults.leaveStopped,
    way: defaults.way,
  }
}

const tagsOf = (text: string) => text.split(",").map(tag => tag.trim()).filter(Boolean)

export function transferDefaultsOf(value: TransferFormValue): TransferDefaults {
  return {
    targetInstanceId: value.targetInstanceId,
    savePath: value.savePath.trim(),
    savePathFromSource: value.savePathFromSource,
    category: value.categoryFromSource ? "" : value.category,
    categoryFromSource: value.categoryFromSource,
    tags: tagsOf(value.tags),
    tagsFromSource: value.tagsFromSource,
    leaveCrossSeeds: !value.moveCrossSeeds,
    after: value.after,
    leaveStopped: value.leaveStopped,
    way: value.way,
  }
}

export function transferChoicesOf(value: TransferFormValue, sourceInstanceId: number): TransferChoices | null {
  if (value.targetInstanceId === null) return null
  return { ...transferDefaultsOf(value), sourceInstanceId, targetInstanceId: value.targetInstanceId }
}

export function countChangedOptions(value: TransferFormValue, base: TransferFormValue): number {
  const was = transferDefaultsOf(base)
  const is = transferDefaultsOf(value)
  return [
    is.savePath !== was.savePath || is.savePathFromSource !== was.savePathFromSource,
    is.category !== was.category || is.categoryFromSource !== was.categoryFromSource,
    is.tags.join(",") !== was.tags.join(",") || is.tagsFromSource !== was.tagsFromSource,
    is.way !== was.way,
    is.leaveStopped !== was.leaveStopped,
    is.leaveCrossSeeds !== was.leaveCrossSeeds,
  ].filter(Boolean).length
}
