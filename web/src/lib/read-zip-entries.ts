/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type ZipEntryProgress = (done: number) => void

const LOCAL_HEADER_SIGNATURE = 0x04034b50
const LOCAL_HEADER_SIZE = 30
const DATA_DESCRIPTOR_FLAG = 0x8
const ERROR_REPORT_NAME = "export-errors.txt"

export function zipEntryCounter(onEntry: ZipEntryProgress): (chunk: Uint8Array) => void {
  const header = new Uint8Array(LOCAL_HEADER_SIZE)
  const view = new DataView(header.buffer)
  const decoder = new TextDecoder()
  let headerFilled = 0
  let name = new Uint8Array(0)
  let nameFilled = 0
  let remaining = 0
  let done = 0
  let stopped = false

  const finishEntry = () => {
    if (decoder.decode(name) === ERROR_REPORT_NAME) return
    done += 1
    onEntry(done)
  }

  return chunk => {
    let offset = 0
    while (!stopped && offset < chunk.length) {
      if (remaining > 0) {
        const step = Math.min(remaining, chunk.length - offset)
        const nameStep = Math.min(step, name.length - nameFilled)
        name.set(chunk.subarray(offset, offset + nameStep), nameFilled)
        nameFilled += nameStep
        remaining -= step
        offset += step
        if (remaining === 0) finishEntry()
        continue
      }

      const step = Math.min(LOCAL_HEADER_SIZE - headerFilled, chunk.length - offset)
      header.set(chunk.subarray(offset, offset + step), headerFilled)
      headerFilled += step
      offset += step
      if (headerFilled < LOCAL_HEADER_SIZE) return
      headerFilled = 0

      if (view.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE || (view.getUint16(6, true) & DATA_DESCRIPTOR_FLAG) !== 0) {
        stopped = true
        return
      }
      name = new Uint8Array(view.getUint16(26, true))
      nameFilled = 0
      remaining = name.length + view.getUint16(28, true) + view.getUint32(18, true)
      if (remaining === 0) finishEntry()
    }
  }
}

export async function readZipCountingEntries(response: Response, onEntry: ZipEntryProgress): Promise<Blob> {
  if (!response.body) return response.blob()
  const reader = response.body.getReader()
  const count = zipEntryCounter(onEntry)
  const chunks: BlobPart[] = []
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    chunks.push(chunk.value)
    count(chunk.value)
  }
  return new Blob(chunks, { type: response.headers.get("Content-Type") ?? "" })
}
