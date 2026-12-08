/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const CLEARANCE_PROPERTY = "--toast-clearance"

export function keepToastsAbove(bar: HTMLElement | null) {
  if (!bar) return
  const host = document.body
  const measure = () => {
    host.style.setProperty(CLEARANCE_PROPERTY, `${Math.max(0, window.innerHeight - bar.getBoundingClientRect().top)}px`)
  }
  const sizes = new ResizeObserver(measure)
  sizes.observe(bar)
  window.addEventListener("resize", measure)
  measure()
  return () => {
    sizes.disconnect()
    window.removeEventListener("resize", measure)
    host.style.removeProperty(CLEARANCE_PROPERTY)
  }
}
