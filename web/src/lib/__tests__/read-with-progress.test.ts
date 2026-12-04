/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it, vi } from "vitest"

import { readBlobWithProgress } from "../read-with-progress"

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

describe("readBlobWithProgress", () => {
  it("reports the bytes of each chunk against Content-Length and keeps the whole body", async () => {
    const response = new Response(streamOf(["abcd", "efgh", "ij"]), { headers: { "Content-Length": "10", "Content-Type": "text/plain" } })
    const onProgress = vi.fn()

    const blob = await readBlobWithProgress(response, onProgress)

    expect(onProgress.mock.calls).toEqual([[4, 10], [8, 10], [10, 10]])
    expect(await blob.text()).toBe("abcdefghij")
    expect(blob.type).toBe("text/plain")
  })

  it("never reports more than Content-Length when the body grows past it", async () => {
    const response = new Response(streamOf(["abcd", "efgh"]), { headers: { "Content-Length": "5" } })
    const onProgress = vi.fn()

    await readBlobWithProgress(response, onProgress)

    expect(onProgress.mock.calls).toEqual([[4, 5], [5, 5]])
  })

  it("reports against the expected size when the server sends no Content-Length, as for a compressed body", async () => {
    const response = new Response(streamOf(["abcd", "efgh"]))
    const onProgress = vi.fn()

    const blob = await readBlobWithProgress(response, onProgress, 8)

    expect(onProgress.mock.calls).toEqual([[4, 8], [8, 8]])
    expect(await blob.text()).toBe("abcdefgh")
  })

  it("reads the body at once without Content-Length or an expected size", async () => {
    const response = new Response(streamOf(["abc"]))
    const onProgress = vi.fn()

    const blob = await readBlobWithProgress(response, onProgress)

    expect(onProgress).not.toHaveBeenCalled()
    expect(await blob.text()).toBe("abc")
  })
})
