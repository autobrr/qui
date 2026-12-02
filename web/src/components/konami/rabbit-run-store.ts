/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"
import { jumpRabbitRun, newRabbitRun, stepRabbitRun, type RabbitRun } from "./rabbit-run"

const LONGEST_FRAME_MS = 50

let game = newRabbitRun()
let frame = 0
let lastFrameAt = 0
const readers = new Set<() => void>()

function show(next: RabbitRun) {
  if (next === game) return
  game = next
  for (const reader of readers) reader()
}

function onFrame(now: number) {
  show(stepRabbitRun(game, Math.min(now - lastFrameAt, LONGEST_FRAME_MS), Math.random))
  lastFrameAt = now
  frame = requestAnimationFrame(onFrame)
}

function subscribe(reader: () => void): () => void {
  readers.add(reader)
  if (readers.size === 1) {
    lastFrameAt = performance.now()
    frame = requestAnimationFrame(onFrame)
  }
  return () => {
    readers.delete(reader)
    if (readers.size === 0) cancelAnimationFrame(frame)
  }
}

function readGame(): RabbitRun {
  return game
}

export function useRabbitRun(): RabbitRun {
  return useSyncExternalStore(subscribe, readGame)
}

export function jumpRabbit() {
  show(jumpRabbitRun(game))
}

export function resetRabbitRun() {
  show(newRabbitRun(game.best))
}
