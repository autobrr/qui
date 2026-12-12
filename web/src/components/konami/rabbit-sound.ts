/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { JUMP_LIFT, SHIELD_COST, type RabbitRun } from "./rabbit-run"

function chirp(audio: AudioContext, ...notes: number[]) {
  for (const [i, hz] of notes.entries()) {
    const start = audio.currentTime + i * .07
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    tone.type = "square"
    tone.frequency.value = hz
    gain.gain.setValueAtTime(.035, start)
    gain.gain.exponentialRampToValueAtTime(.001, start + .11)
    tone.connect(gain).connect(audio.destination)
    tone.start(start)
    tone.stop(start + .12)
  }
}

export function playRabbitSound(audio: AudioContext, last: RabbitRun, game: RabbitRun) {
  if (audio.state !== "running") return
  if (game.phase === "over" && last.phase !== "over") chirp(audio, 330, 247, 185, 110)
  if (game.phase !== "running") return
  if (game.carrots > last.carrots) {
    if (game.carrots === SHIELD_COST) chirp(audio, 784, 988, 1175, 1568)
    else chirp(audio, 659, 784 + game.carrots * 100)
  } else if (last.carrots === SHIELD_COST && game.carrots === 0) chirp(audio, 880, 440, 220)
  else if (game.lift === JUMP_LIFT && last.lift !== JUMP_LIFT) chirp(audio, 392, 587)
}

export function startRabbitSound() {
  const audio = new AudioContext()
  chirp(audio, 523, 784)
  return audio
}
