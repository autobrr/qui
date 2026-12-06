/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

function toHexChannel(linear: number): string {
  const clamped = Math.min(1, Math.max(0, linear))
  const srgb = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * (clamped ** (1 / 2.4)) - 0.055
  return Math.round(Math.min(1, Math.max(0, srgb)) * 255).toString(16).padStart(2, "0")
}

export function oklchToHex(value: string): string {
  const trimmed = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase()
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgbMatch) {
    const hex = [rgbMatch[1], rgbMatch[2], rgbMatch[3]]
      .map(v => Math.round(Math.min(255, Math.max(0, parseFloat(v)))).toString(16).padStart(2, "0"))
      .join("")
    return `#${hex}`
  }

  const match = trimmed.match(/oklch\(\s*([^)/]+)(?:\/[^)]+)?\)/i)
  if (!match) return "#0a0a0a"

  const parts = match[1].trim().split(/\s+/)
  if (parts.length < 3) return "#0a0a0a"

  const rawL = parts[0]
  const l = rawL.endsWith("%") ? parseFloat(rawL) / 100 : parseFloat(rawL)
  const c = parseFloat(parts[1])
  const h = parts[2] === "none" ? 0 : parseFloat(parts[2])
  if (!Number.isFinite(l) || !Number.isFinite(c) || !Number.isFinite(h)) return "#0a0a0a"

  const rad = (h * Math.PI) / 180
  const a = c * Math.cos(rad)
  const b = c * Math.sin(rad)

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.2914855480 * b

  const l3 = l_ * l_ * l_
  const m3 = m_ * m_ * m_
  const s3 = s_ * s_ * s_

  const r = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3
  const bl = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3

  return `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(bl)}`
}
