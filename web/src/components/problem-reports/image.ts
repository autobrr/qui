/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const REPORT_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
export const MAX_REPORT_IMAGE_BYTES = 10 << 20

export type ReportImageType = (typeof REPORT_IMAGE_TYPES)[number]
export type ReportImageRefusal = "unsupported" | "unreadable" | "tooLarge"
type EncodeImage = (type: ReportImageType) => Promise<Blob | null>
export type DrawImage = (file: Blob) => Promise<EncodeImage>
type EncodedReportImage = { ok: true; image: Blob } | { ok: false; refusal: ReportImageRefusal }

function isReportImageType(type: string): type is ReportImageType {
  return REPORT_IMAGE_TYPES.some((accepted) => accepted === type)
}

export async function encodeReportImage(file: Blob, draw: DrawImage): Promise<EncodedReportImage> {
  if (!isReportImageType(file.type)) return { ok: false, refusal: "unsupported" }

  let encoded: Blob | null
  try {
    const encode = await draw(file)
    const own = await encode(file.type)
    const webp = file.type === "image/webp" ? own : await encode("image/webp")
    encoded = webp?.type === "image/webp" && (own === null || webp.size < own.size) ? webp : own
  } catch {
    return { ok: false, refusal: "unreadable" }
  }

  if (encoded === null) return { ok: false, refusal: "unreadable" }
  if (encoded.size > MAX_REPORT_IMAGE_BYTES) return { ok: false, refusal: "tooLarge" }
  return { ok: true, image: encoded }
}
