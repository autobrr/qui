/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { useKonamiEggOn, useKonamiEggOpens } from "@/lib/konami-egg"
import { RabbitRunDialog } from "./RabbitRunDialog"

const CRT_LAYERS = ["static", "hum", "tear", "veil", "tube"]

export function KonamiEasterEgg() {
  const opens = useKonamiEggOpens()
  const on = useKonamiEggOn()
  const [closed, setClosed] = useState(opens)
  if (!on) return null

  return (
    <>
      <div data-konami-retro="" aria-hidden="true" className="pointer-events-none fixed inset-0 z-60">
        {CRT_LAYERS.map((layer) => (
          <span key={layer} data-crt={layer} />
        ))}
      </div>
      <RabbitRunDialog open={opens !== closed} onClose={() => setClosed(opens)} />
    </>
  )
}
