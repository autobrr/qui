/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { busyTorrentKeys, getTorrentEdits, subscribeToTorrentEdits } from "@/lib/pending-torrent-edits"
import { useMemo, useSyncExternalStore } from "react"

export function usePendingTorrentEdits() {
  return useSyncExternalStore(subscribeToTorrentEdits, getTorrentEdits)
}

export function useBusyTorrentKeys(): ReadonlySet<string> {
  const edits = usePendingTorrentEdits()
  return useMemo(() => busyTorrentKeys(edits), [edits])
}
