/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import { useKonamiCodeEntries } from "@/lib/konami-code"
import { RabbitRunDialog } from "./RabbitRunDialog"

const CRT_LAYERS = ["static", "hum", "tear", "veil", "tube"]

export function KonamiEasterEgg() {
  const entries = useKonamiCodeEntries()
  const [closed, setClosed] = useState(entries)
  if (entries === 0) return null

  return (
    <>
      <div data-konami-retro="" aria-hidden="true" className="pointer-events-none fixed inset-0 z-60">
        {CRT_LAYERS.map((layer) => (
          <span key={layer} data-crt={layer} />
        ))}
      </div>
      <RabbitRunDialog open={entries !== closed} onClose={() => setClosed(entries)} />
    </>
  )
}
