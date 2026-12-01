/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const loadWhatsNewDialog = () => import("./WhatsNewDialog")

let warmedBody: string | undefined

export function warmWhatsNew(body: string | undefined) {
  if (!body || warmedBody === body) return
  warmedBody = body
  void loadWhatsNewDialog()
  void import("./preload").then(module => module.preloadReleaseImages(body))
}
