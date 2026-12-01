/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { encodeReportImage, MAX_REPORT_IMAGE_BYTES, type DrawImage, type ReportImageType } from "@/components/problem-reports/image"

function bytes(size: number, type: string) {
  return new Blob([new Uint8Array(size)], { type })
}

function drawing(sizes: Partial<Record<ReportImageType, Blob | null>>) {
  const asked: ReportImageType[] = []
  const draw: DrawImage = async () => async (type) => {
    asked.push(type)
    return sizes[type] ?? null
  }
  return { draw, asked }
}

async function picked(file: Blob, draw: DrawImage) {
  const result = await encodeReportImage(file, draw)
  if (!result.ok) throw new Error(`refused: ${result.refusal}`)
  return result.image
}

describe("encodeReportImage", () => {
  it("picks the WebP when it is smaller than the image in its own format", async () => {
    const webp = bytes(300, "image/webp")
    const { draw } = drawing({ "image/png": bytes(500, "image/png"), "image/webp": webp })

    expect(await picked(bytes(400, "image/png"), draw)).toBe(webp)
  })

  it("keeps the own format when the WebP is not smaller", async () => {
    const jpeg = bytes(300, "image/jpeg")
    const { draw } = drawing({ "image/jpeg": jpeg, "image/webp": bytes(300, "image/webp") })

    expect(await picked(bytes(400, "image/jpeg"), draw)).toBe(jpeg)
  })

  it("never returns the bytes it was given, also when they are the smallest", async () => {
    const file = bytes(10, "image/png")
    const png = bytes(900, "image/png")
    const { draw } = drawing({ "image/png": png, "image/webp": bytes(800, "image/png") })

    expect(await picked(file, draw)).toBe(png)
  })

  it("uses the PNG or JPEG output of a browser that cannot encode WebP", async () => {
    const png = bytes(900, "image/png")
    const { draw } = drawing({ "image/png": png, "image/webp": bytes(100, "image/png") })

    expect(await picked(bytes(400, "image/png"), draw)).toBe(png)
  })

  it("encodes a WebP once, and takes the PNG a browser that cannot encode WebP gives", async () => {
    const png = bytes(900, "image/png")
    const { draw, asked } = drawing({ "image/webp": png })

    expect(await picked(bytes(400, "image/webp"), draw)).toBe(png)
    expect(asked).toEqual(["image/webp"])
  })

  it("refuses an encoded image larger than 10 MiB, and takes one of exactly 10 MiB", async () => {
    const tooLarge = drawing({ "image/png": bytes(MAX_REPORT_IMAGE_BYTES + 1, "image/png") })
    expect(await encodeReportImage(bytes(1, "image/png"), tooLarge.draw)).toEqual({ ok: false, refusal: "tooLarge" })

    const largest = bytes(MAX_REPORT_IMAGE_BYTES, "image/png")
    const fits = drawing({ "image/png": largest })
    expect(await picked(bytes(MAX_REPORT_IMAGE_BYTES + 5, "image/png"), fits.draw)).toBe(largest)
  })

  it.each(["image/gif", "image/svg+xml", "application/pdf", ""])("refuses %j without drawing it", async (type) => {
    const { draw, asked } = drawing({ "image/png": bytes(1, "image/png") })

    expect(await encodeReportImage(bytes(10, type), draw)).toEqual({ ok: false, refusal: "unsupported" })
    expect(asked).toEqual([])
  })

  it("says it cannot read an image that the browser cannot draw or encode", async () => {
    const broken: DrawImage = async () => { throw new Error("decode failed") }
    expect(await encodeReportImage(bytes(10, "image/png"), broken)).toEqual({ ok: false, refusal: "unreadable" })

    const { draw } = drawing({})
    expect(await encodeReportImage(bytes(10, "image/png"), draw)).toEqual({ ok: false, refusal: "unreadable" })
  })
})
