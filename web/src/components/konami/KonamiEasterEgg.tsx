/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { paintKonamiLook, useKonamiEggOn, useKonamiEggOpens } from "@/lib/konami-egg"
import { RabbitRunDialog } from "./RabbitRunDialog"

const CRT_LAYERS = ["static", "hum", "tear", "veil", "tube"]

interface RetroScreenProps {
  gameOpen: boolean
  onGameClose: () => void
}

function RetroScreen({ gameOpen, onGameClose }: RetroScreenProps) {
  const [black, setBlack] = useState(false)
  if (!black) {
    return (
      <div
        data-konami-fade=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-60"
        onAnimationEnd={() => {
          paintKonamiLook()
          setBlack(true)
        }}
      />
    )
  }

  return (
    <>
      <div data-konami-retro="" aria-hidden="true" className="pointer-events-none fixed inset-0 z-60">
        {CRT_LAYERS.map((layer) => (
          <span key={layer} data-crt={layer} />
        ))}
      </div>
      <RabbitRunDialog open={gameOpen} onClose={onGameClose} />
    </>
  )
}

export function KonamiEasterEgg() {
  const opens = useKonamiEggOpens()
  const on = useKonamiEggOn()
  const [closed, setClosed] = useState(opens)
  if (!on) return null

  return <RetroScreen gameOpen={opens !== closed} onGameClose={() => setClosed(opens)} />
}
