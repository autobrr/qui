/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"
import { isClientSettingsLoaded, parseJsonNumber, readClientSetting, subscribeClientSettingsLoaded, useClientSetting, writeClientSetting } from "@/lib/client-settings"
import { RESTART_MS, jumpRabbitRun, newRabbitRun, stepRabbitRun, type RabbitRun } from "./rabbit-run"
import { playRabbitSound, startRabbitSound } from "./rabbit-sound"

const LONGEST_FRAME_MS = 50
const BEST_SCORE_KEY = "qui-rabbit-run-best"
const BEST_SCORE = { defaultValue: 0, parse: parseJsonNumber }

let game = newRabbitRun()
let sound: AudioContext | undefined
let frame = 0
let lastFrameAt = 0
const readers = new Set<() => void>()

function show(next: RabbitRun) {
  if (next === game) return
  if (sound) playRabbitSound(sound, game, next)
  game = next
  for (const reader of readers) reader()
}

function saveBestScore(score: number) {
  if (isClientSettingsLoaded() && score > readClientSetting(BEST_SCORE_KEY, BEST_SCORE)) writeClientSetting(BEST_SCORE_KEY, score)
}

subscribeClientSettingsLoaded(() => saveBestScore(game.best))

function onFrame(now: number) {
  const next = stepRabbitRun(game, Math.max(0, Math.min(now - lastFrameAt, LONGEST_FRAME_MS)), Math.random)
  if (next.phase === "over" && game.phase === "running") saveBestScore(next.best)
  lastFrameAt = now
  if (next.phase === "running" || (next.phase === "over" && next.restMs < RESTART_MS)) {
    frame = requestAnimationFrame(onFrame)
  }
  show(next)
}

export function pauseRabbit() {
  if (game.phase !== "running") return
  cancelAnimationFrame(frame)
  show({ ...game, phase: "paused" })
}

function pauseIfHidden() {
  if (document.hidden) pauseRabbit()
}

function subscribe(reader: () => void): () => void {
  readers.add(reader)
  if (readers.size === 1) {
    window.addEventListener("blur", pauseRabbit)
    document.addEventListener("visibilitychange", pauseIfHidden)
  }
  return () => {
    readers.delete(reader)
    if (readers.size > 0) return
    window.removeEventListener("blur", pauseRabbit)
    document.removeEventListener("visibilitychange", pauseIfHidden)
    cancelAnimationFrame(frame)
    stopSound()
    game = newRabbitRun(game.best)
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
  const next = jumpRabbitRun(game)
  if (next.phase === "running" && game.phase !== "running" && readers.size > 0) {
    lastFrameAt = performance.now()
    frame = requestAnimationFrame(onFrame)
  }
  show(next)
}

function stopSound() {
  void sound?.close()
  sound = undefined
}

export function toggleRabbitSound() {
  if (sound) stopSound()
  else {
    try {
      sound = startRabbitSound()
    } catch {
      return
    }
  }
  for (const reader of readers) reader()
}

export function useRabbitSound() {
  return useSyncExternalStore(subscribe, () => !!sound)
}
