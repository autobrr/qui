/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { LINUX_VOCAB, SHEET_VOCAB, type IncognitoVocab } from "./vocab"

export type IncognitoFlavor = "linux" | "sheet"

export type FakeKind =
  | "torrentName"
  | "file"
  | "folder"
  | "tracker"
  | "category"
  | "tag"
  | "savePath"
  | "comment"
  | "createdBy"
  | "releaseGroup"

const numberBeforeExtension = (fake: string, n: number): string => {
  const dot = fake.lastIndexOf(".")
  return dot > 0 ? `${fake.slice(0, dot)}-${n}${fake.slice(dot)}` : `${fake}-${n}`
}

const numberFirstLabel = (fake: string, n: number): string => {
  const dot = fake.indexOf(".")
  return dot > 0 ? `${fake.slice(0, dot)}-${n}${fake.slice(dot)}` : `${fake}-${n}`
}

const numberSuffix = (fake: string, n: number): string => `${fake}-${n}`

const numberSentence = (fake: string, n: number): string => `${fake} (${n})`

const KINDS: Record<FakeKind, { pool: (vocab: IncognitoVocab) => string[]; number: (fake: string, n: number) => string }> = {
  torrentName: { pool: vocab => vocab.names, number: numberBeforeExtension },
  file: { pool: vocab => vocab.names, number: numberBeforeExtension },
  folder: { pool: vocab => vocab.folderNames, number: numberSuffix },
  tracker: { pool: vocab => vocab.trackers, number: numberFirstLabel },
  category: { pool: vocab => vocab.categories, number: numberSuffix },
  tag: { pool: vocab => vocab.tags, number: numberSuffix },
  savePath: { pool: vocab => vocab.savePaths, number: numberSuffix },
  comment: { pool: vocab => vocab.releaseNotes, number: numberSentence },
  createdBy: { pool: vocab => vocab.releaseTeams, number: numberSentence },
  releaseGroup: { pool: vocab => vocab.releaseTeams, number: numberSentence },
}

const slots = new Map<string, Map<string, number>>()

function slot(scope: string, key: string): number {
  let keys = slots.get(scope)
  if (!keys) {
    keys = new Map()
    slots.set(scope, keys)
  }
  let index = keys.get(key)
  if (index === undefined) {
    index = keys.size
    keys.set(key, index)
  }
  return index
}

export function fakeValue(flavor: IncognitoFlavor, kind: FakeKind, key: string): string {
  const { pool: pick, number } = KINDS[kind]
  const pool = pick(flavor === "sheet" ? SHEET_VOCAB : LINUX_VOCAB)
  const index = slot(`${flavor}:${kind}`, key)
  const fake = pool[index % pool.length]
  const round = Math.floor(index / pool.length)
  return round === 0 ? fake : number(fake, round + 1)
}

export function fakeTrackerUrl(flavor: IncognitoFlavor, host: string, url: string): string {
  const domain = fakeValue(flavor, "tracker", host)
  const index = slot(`${flavor}:trackerUrl:${host}`, url)
  return `https://${domain}/announce${index === 0 ? "" : `-${index + 1}`}`
}

function xorshift(state: number): number {
  let x = state
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  return x >>> 0
}

export function fakeHash(hash: string): string {
  let state = Math.imul(slot("hash", hash) + 1, 0x9e3779b1) >>> 0
  let out = ""
  while (out.length < hash.length) {
    state = xorshift(state)
    out += state.toString(16).padStart(8, "0")
  }
  return out.slice(0, hash.length)
}

const RATIO_RANGES = [
  { min: 0.1, max: 0.5, weight: 15 },
  { min: 0.5, max: 1.0, weight: 20 },
  { min: 1.0, max: 2.0, weight: 30 },
  { min: 2.0, max: 5.0, weight: 25 },
  { min: 5.0, max: 10.0, weight: 10 },
]

const RATIO_WEIGHT = RATIO_RANGES.reduce((sum, range) => sum + range.weight, 0)

export function fakeRatio(hash: string): number {
  let hashSum = 0
  for (let i = 0; i < Math.min(10, hash.length); i++) {
    hashSum += hash.charCodeAt(i) * (i + 5)
  }
  let weightPosition = hashSum % RATIO_WEIGHT
  for (const range of RATIO_RANGES) {
    if (weightPosition < range.weight) {
      return range.min + (range.max - range.min) * ((hashSum * 7) % 1000 / 1000)
    }
    weightPosition -= range.weight
  }
  return 1.5
}

export const FAKE_PEER_ADDRESS = "192.168.x.x:xxxxx"
