/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSpreadsheetDisguise } from "@/lib/spreadsheet-disguise"
import { extractTrackerHost } from "@/lib/tracker-customizations"
import type { TFunction } from "i18next"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { FAKE_PEER_ADDRESS, fakeHash, fakeRatio, fakeTrackerUrl, fakeValue, type FakeKind, type IncognitoFlavor } from "./fake-values"
import { useIncognitoMode } from "./mode"

export { useIncognitoMode } from "./mode"

export interface IncognitoView {
  on: boolean
  torrentName: (torrent: { hash: string; name: string }) => string
  hash: (hash: string) => string
  tracker: (tracker: string) => string
  trackerMessage: (message: string) => string
  reason: (text: string) => string
  savePath: (path: string) => string
  filePath: (path: string) => string
  category: (category: string) => string
  tag: (tag: string) => string
  tags: (tags: string) => string
  comment: (comment: string) => string
  createdBy: (createdBy: string) => string
  releaseGroup: (group: string) => string
  peerAddress: (address: string) => string
  ratio: (torrent: { hash: string; ratio: number }) => number
}

function same<T>(value: T): T {
  return value
}

const REAL_VIEW: IncognitoView = {
  on: false,
  torrentName: torrent => torrent.name,
  hash: same,
  tracker: same,
  trackerMessage: same,
  reason: same,
  savePath: same,
  filePath: same,
  category: same,
  tag: same,
  tags: same,
  comment: same,
  createdBy: same,
  releaseGroup: same,
  peerAddress: same,
  ratio: torrent => torrent.ratio,
}

const PEER_SOURCE_ROW = /^\*\* \[(DHT|PeX|LSD)\] \*\*$/

function fakeView(flavor: IncognitoFlavor, t: TFunction): IncognitoView {
  const fake = (kind: FakeKind) => (value: string) => value ? fakeValue(flavor, kind, value) : value
  const tag = fake("tag")
  const folder = fake("folder")
  const file = fake("file")
  return {
    on: true,
    torrentName: torrent => fakeValue(flavor, "torrentName", torrent.hash.toLowerCase() || torrent.name),
    hash: hash => hash ? fakeHash(hash.toLowerCase()) : hash,
    tracker: tracker => {
      if (!tracker.trim() || PEER_SOURCE_ROW.test(tracker)) return tracker
      const host = extractTrackerHost(tracker)
      if (!host) return fakeValue(flavor, "tracker", tracker.trim().toLowerCase())
      return tracker.includes("://") ? fakeTrackerUrl(flavor, host, tracker.trim()) : fakeValue(flavor, "tracker", host)
    },
    trackerMessage: message => message ? t("torrents:detailsPanel.trackerMessageHidden") : message,
    reason: text => text ? t("transfers:incognitoHidden") : text,
    savePath: fake("savePath"),
    filePath: path => {
      const segments = path.split("/")
      return segments.map((segment, i) => i === segments.length - 1 ? file(segment) : folder(segment)).join("/")
    },
    category: fake("category"),
    tag,
    tags: tags => tags.split(",").map(item => item.trim()).filter(Boolean).map(tag).join(", "),
    comment: fake("comment"),
    createdBy: fake("createdBy"),
    releaseGroup: fake("releaseGroup"),
    peerAddress: address => address ? FAKE_PEER_ADDRESS : address,
    ratio: torrent => fakeRatio(torrent.hash),
  }
}

export function useIncognito(): IncognitoView {
  const [on] = useIncognitoMode()
  const sheet = useSpreadsheetDisguise()
  const { t } = useTranslation()
  return useMemo(() => on ? fakeView(sheet ? "sheet" : "linux", t) : REAL_VIEW, [on, sheet, t])
}
