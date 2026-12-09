/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ExtendRangeInput, SelectionRangeRun } from "@/lib/torrent-selection"
import type { Torrent } from "@/types"
import type { TorrentRow } from "@/components/torrents/tanstackTableFeatures"
import type { Virtualizer } from "@tanstack/react-virtual"
import { useEffect, useRef, type RefObject } from "react"

const LOAD_MORE_THRESHOLD = 50

export interface UseTorrentTableArrowNavigationParams {
  rows: TorrentRow[]
  virtualizer: Virtualizer<HTMLDivElement, Element>
  safeLoadedRows: number
  loadMore: () => void
  isReadOnly: boolean
  isAllSelected: boolean
  selectedTorrent?: Torrent | null
  selectedKeys: ReadonlySet<string>
  rangeRun: SelectionRangeRun | null
  lastSelectedIndexRef: RefObject<number | null>
  getSelectionIdentity: (torrent: Torrent) => string
  selectOnly: (torrent: Torrent, index: number) => void
  extendRange: (input: ExtendRangeInput, index: number) => void
  onTorrentSelect?: (torrent: Torrent | null) => void
}

function resolveRowIndex(
  rows: TorrentRow[],
  index: number,
  key: string,
  getSelectionIdentity: (torrent: Torrent) => string
): number {
  if (index >= 0 && index < rows.length && getSelectionIdentity(rows[index].original) === key) {
    return index
  }
  return rows.findIndex(row => getSelectionIdentity(row.original) === key)
}

function collectRangeKeys(
  rows: TorrentRow[],
  startIndex: number,
  endIndex: number,
  getSelectionIdentity: (torrent: Torrent) => string
): string[] {
  const from = Math.min(startIndex, endIndex)
  const to = Math.max(startIndex, endIndex)
  const keys: string[] = []
  for (let i = from; i <= to; i++) {
    keys.push(getSelectionIdentity(rows[i].original))
  }
  return keys
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null
  if (!element) {
    return false
  }

  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    element.closest("[role=\"dialog\"]") !== null ||
    element.closest("[role=\"combobox\"]") !== null ||
    element.closest("[data-torrent-details-panel]") !== null
  )
}

export function useTorrentTableArrowNavigation({
  rows,
  virtualizer,
  safeLoadedRows,
  loadMore,
  isReadOnly,
  isAllSelected,
  selectedTorrent,
  selectedKeys,
  rangeRun,
  lastSelectedIndexRef,
  getSelectionIdentity,
  selectOnly,
  extendRange,
  onTorrentSelect,
}: UseTorrentTableArrowNavigationParams) {
  const lastRunRef = useRef<{ rows: TorrentRow[]; startIndex: number } | null>(null)

  useEffect(() => {
    const findCursorIndex = (): number => {
      if (selectedTorrent) {
        const identity = getSelectionIdentity(selectedTorrent)
        const index = rows.findIndex(row => getSelectionIdentity(row.original) === identity)
        if (index !== -1) {
          return index
        }
      }

      if (selectedKeys.size === 1) {
        const [key] = selectedKeys
        const index = rows.findIndex(row => getSelectionIdentity(row.original) === key)
        if (index !== -1) {
          return index
        }
      }

      const anchor = lastSelectedIndexRef.current
      return anchor !== null && anchor >= 0 && anchor < rows.length ? anchor : -1
    }

    const scrollAndLoad = (targetIndex: number) => {
      virtualizer.scrollToIndex(targetIndex)
      if (targetIndex >= safeLoadedRows - LOAD_MORE_THRESHOLD) {
        loadMore()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
        return
      }

      if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Enter") {
        return
      }

      if (event.key === "Enter" && event.shiftKey) {
        return
      }

      if (isTypingTarget(event.target)) {
        return
      }

      if (rows.length === 0 || safeLoadedRows === 0) {
        return
      }

      if (event.key === "Enter") {
        if (event.target instanceof Element && event.target.closest("button, a[href]")) {
          return
        }
        const cursorIndex = findCursorIndex()
        const row = rows[cursorIndex]
        if (!row || selectedTorrent) {
          return
        }

        event.preventDefault()
        onTorrentSelect?.(row.original)
        return
      }

      const delta = event.key === "ArrowDown" ? 1 : -1
      const lastIndex = safeLoadedRows - 1
      const stepFrom = (index: number) => Math.min(lastIndex, Math.max(0, index + delta))

      if (event.shiftKey) {
        if (isAllSelected || isReadOnly) {
          return
        }

        const torrentKey = selectedTorrent ? getSelectionIdentity(selectedTorrent) : null
        const activeRun = rangeRun && (!torrentKey || torrentKey === rangeRun.cursorKey) ? rangeRun : null
        const cached = lastRunRef.current
        const sameRows = cached !== null && cached.rows === rows

        let startIndex = -1
        let currentCursorIndex = -1
        let continuing = false

        if (activeRun) {
          startIndex = resolveRowIndex(rows, sameRows ? cached.startIndex : -1, activeRun.startKey, getSelectionIdentity)
          currentCursorIndex = resolveRowIndex(rows, lastSelectedIndexRef.current ?? -1, activeRun.cursorKey, getSelectionIdentity)
          continuing = startIndex !== -1 && currentCursorIndex !== -1
        }

        if (!continuing) {
          const cursorIndex = findCursorIndex()
          startIndex = cursorIndex
          currentCursorIndex = cursorIndex
        }

        if (startIndex !== -1) {
          const targetIndex = stepFrom(currentCursorIndex)
          const targetRow = rows[targetIndex]
          const startRow = rows[startIndex]
          if (!targetRow || !startRow) {
            return
          }

          event.preventDefault()

          const startKey = getSelectionIdentity(startRow.original)
          const targetKey = getSelectionIdentity(targetRow.original)
          const currentCursorKey = getSelectionIdentity(rows[currentCursorIndex].original)

          if (targetIndex !== currentCursorIndex || !selectedKeys.has(targetKey) || (continuing && !sameRows)) {
            if (continuing && sameRows && targetIndex !== currentCursorIndex) {
              const growing = Math.abs(targetIndex - startIndex) > Math.abs(currentCursorIndex - startIndex)
              if (growing) {
                extendRange({ startKey, cursorKey: targetKey, step: { kind: "add", key: targetKey } }, targetIndex)
              } else if (currentCursorKey !== startKey && currentCursorKey !== targetKey) {
                extendRange({ startKey, cursorKey: targetKey, step: { kind: "remove", key: currentCursorKey } }, targetIndex)
              } else {
                extendRange({ startKey, cursorKey: targetKey, rangeKeys: collectRangeKeys(rows, startIndex, targetIndex, getSelectionIdentity) }, targetIndex)
              }
            } else {
              extendRange(
                {
                  startKey,
                  cursorKey: targetKey,
                  rangeKeys: collectRangeKeys(rows, startIndex, targetIndex, getSelectionIdentity),
                  reset: !continuing,
                },
                targetIndex
              )
            }
            lastRunRef.current = { rows, startIndex }
          }

          if (selectedTorrent && torrentKey !== targetKey) {
            onTorrentSelect?.(targetRow.original)
          }

          scrollAndLoad(targetIndex)
          return
        }
      }

      const cursorIndex = findCursorIndex()
      const targetIndex = cursorIndex === -1 ? (delta > 0 ? 0 : lastIndex) : stepFrom(cursorIndex)

      const targetRow = rows[targetIndex]
      if (!targetRow) {
        return
      }

      event.preventDefault()

      if (isReadOnly) {
        onTorrentSelect?.(targetRow.original)
      } else {
        selectOnly(targetRow.original, targetIndex)

        if (selectedTorrent) {
          onTorrentSelect?.(targetRow.original)
        }
      }

      scrollAndLoad(targetIndex)
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [
    rows,
    virtualizer,
    safeLoadedRows,
    loadMore,
    isReadOnly,
    isAllSelected,
    selectedTorrent,
    selectedKeys,
    rangeRun,
    getSelectionIdentity,
    onTorrentSelect,
    lastSelectedIndexRef,
    selectOnly,
    extendRange,
  ])
}
