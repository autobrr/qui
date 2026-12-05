/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type DownloadProgress = (received: number, total: number) => void

export async function readBlobWithProgress(response: Response, onProgress?: DownloadProgress, expectedTotal?: number): Promise<Blob> {
  const total = Number(response.headers.get("Content-Length")) || expectedTotal || 0
  if (!onProgress || !response.body || !(total > 0)) return response.blob()
  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  let received = 0
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    chunks.push(chunk.value)
    received += chunk.value.byteLength
    onProgress(Math.min(received, total), total)
  }
  return new Blob(chunks, { type: response.headers.get("Content-Type") ?? "" })
}
