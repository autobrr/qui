/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "@/konami-retro.css"
import { useState } from "react"
import { paintKonamiLook } from "@/lib/konami-egg"
import phosphorCss from "../../../../internal/themes/assets/premium/phosphor.css?raw"
import { RabbitRunDialog } from "./RabbitRunDialog"

interface RetroScreenProps {
  gameOpen: boolean
  onGameClose: () => void
}

export function RetroScreen({ gameOpen, onGameClose }: RetroScreenProps) {
  const [black, setBlack] = useState(false)
  if (!black) {
    return (
      <div
        data-konami-fade=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-60"
        onAnimationEnd={() => {
          paintKonamiLook(phosphorCss)
          setBlack(true)
        }}
      />
    )
  }

  return (
    <>
      <div data-konami-retro="" data-game-open={gameOpen} aria-hidden="true" className="pointer-events-none fixed inset-0 z-60">
        <span data-crt="static" />
        <span data-crt="tube" />
      </div>
      <RabbitRunDialog open={gameOpen} onClose={onGameClose} />
    </>
  )
}
