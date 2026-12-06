/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { lazy, Suspense, useState } from "react"
import { useKonamiEggOn, useKonamiEggOpens } from "@/lib/konami-egg"

const SyncRetroScreen = import.meta.env.MODE === "test"
  ? (await import("./KonamiRetroScreen")).RetroScreen
  : null
const LazyRetroScreen = lazy(() => import("./KonamiRetroScreen").then(m => ({ default: m.RetroScreen })))

export function KonamiEasterEgg() {
  const opens = useKonamiEggOpens()
  const on = useKonamiEggOn()
  const [closed, setClosed] = useState(opens)
  if (!on) return null

  if (SyncRetroScreen) {
    return <SyncRetroScreen gameOpen={opens !== closed} onGameClose={() => setClosed(opens)} />
  }

  return (
    <Suspense fallback={null}>
      <LazyRetroScreen gameOpen={opens !== closed} onGameClose={() => setClosed(opens)} />
    </Suspense>
  )
}
