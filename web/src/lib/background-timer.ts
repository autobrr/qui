/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export function startBackgroundTimer(onTick: () => void, intervalMs: number): () => void {
  let worker: Worker | undefined
  let pageTimer: number | undefined

  const fallBackToPageTimer = () => {
    worker?.terminate()
    worker = undefined
    pageTimer ??= window.setInterval(onTick, intervalMs)
  }

  try {
    worker = new Worker(new URL("./background-timer.worker.ts", import.meta.url), { type: "module" })
    worker.onmessage = () => onTick()
    worker.onerror = fallBackToPageTimer
    worker.postMessage(intervalMs)
  } catch {
    fallBackToPageTimer()
  }

  return () => {
    worker?.terminate()
    window.clearInterval(pageTimer)
  }
}
