/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"
import { isClientSettingsLoaded, parseJsonNumber, readClientSetting, subscribeClientSettingsLoaded, useClientSetting, writeClientSetting } from "@/lib/client-settings"
import { jumpRabbitRun, newRabbitRun, stepRabbitRun, type RabbitRun } from "./rabbit-run"

const LONGEST_FRAME_MS = 50
const BEST_SCORE_KEY = "qui-rabbit-run-best"
const BEST_SCORE = { defaultValue: 0, parse: parseJsonNumber }

let game = newRabbitRun()
let frame = 0
let lastFrameAt = 0
const readers = new Set<() => void>()

function show(next: RabbitRun) {
  if (next === game) return
  game = next
  for (const reader of readers) reader()
}

function saveBestScore(score: number) {
  if (isClientSettingsLoaded() && score > readClientSetting(BEST_SCORE_KEY, BEST_SCORE)) writeClientSetting(BEST_SCORE_KEY, score)
}

subscribeClientSettingsLoaded(() => saveBestScore(game.best))

function onFrame(now: number) {
  const next = stepRabbitRun(game, Math.min(now - lastFrameAt, LONGEST_FRAME_MS), Math.random)
  if (next.phase === "over" && game.phase === "running") saveBestScore(next.best)
  show(next)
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

export function useBestScore(): number {
  const [saved] = useClientSetting(BEST_SCORE_KEY, BEST_SCORE)
  return Math.max(saved, useRabbitRun().best)
}

export function jumpRabbit() {
  show(jumpRabbitRun(game))
}

export function resetRabbitRun() {
  show(newRabbitRun(game.best))
}
