/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { readZipCountingEntries, zipEntryCounter } from "@/lib/read-zip-entries"

const archiveWithSizedHeaders = "UEsDBBQAAAgIAAAAAACUW6aaRgAAAD8AAAAlAAAAVFYvU2hvdy5TMDEuMTA4MHAtR1JQIC0gYWFhYWEudG9ycmVudAA/AMD/ZDg6YW5ub3VuY2UxNDpodHRwOi8vYS50ZXN0NDppbmZvZDQ6bmFtZTE4OlNob3cuUzAxLjEwODBwLUdSUGVlAwBQSwMEFAAACAgAAAAAAFo3bCdGAAAAPwAAACUAAABUVi9TaG93LlMwMi4xMDgwcC1HUlAgLSBiYmJiYi50b3JyZW50AD8AwP9kODphbm5vdW5jZTE0Omh0dHA6Ly9hLnRlc3Q0OmluZm9kNDpuYW1lMTg6U2hvdy5TMDIuMTA4MHAtR1JQZWUDAFBLAwQUAAAICAAAAAAA0XWxsjYAAAAvAAAAEQAAAGV4cG9ydC1lcnJvcnMudHh0AC8A0P9JbnN0YW5jZSAxL1RWIChjY2NjYzMzMzMzKTogZXhwb3J0IHVuYXZhaWxhYmxlCgMAUEsBAhQAFAAACAgAAAAAAJRbpppGAAAAPwAAACUAAAAAAAAAAAAAAAAAAAAAAFRWL1Nob3cuUzAxLjEwODBwLUdSUCAtIGFhYWFhLnRvcnJlbnRQSwECFAAUAAAICAAAAAAAWjdsJ0YAAAA/AAAAJQAAAAAAAAAAAAAAAACJAAAAVFYvU2hvdy5TMDIuMTA4MHAtR1JQIC0gYmJiYmIudG9ycmVudFBLAQIUABQAAAgIAAAAAADRdbGyNgAAAC8AAAARAAAAAAAAAAAAAAAAABIBAABleHBvcnQtZXJyb3JzLnR4dFBLBQYAAAAAAwADAOUAAAB3AQAAAAA="
const archiveWithDataDescriptors = "UEsDBBQACAAIAAAAAAAAAAAAAAAAAAAAAAAlAAAAVFYvU2hvdy5TMDEuMTA4MHAtR1JQIC0gYWFhYWEudG9ycmVudAA/AMD/ZDg6YW5ub3VuY2UxNDpodHRwOi8vYS50ZXN0NDppbmZvZDQ6bmFtZTE4OlNob3cuUzAxLjEwODBwLUdSUGVlAwBQSwcIlFummkYAAAA/AAAAUEsBAhQAFAAIAAgAAAAAAJRbpppGAAAAPwAAACUAAAAAAAAAAAAAAAAAAAAAAFRWL1Nob3cuUzAxLjEwODBwLUdSUCAtIGFhYWFhLnRvcnJlbnRQSwUGAAAAAAEAAQBTAAAAmQAAAAAA"

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0))
}

function countInChunks(archive: Uint8Array<ArrayBuffer>, chunkSize: number): number[] {
  const seen: number[] = []
  const count = zipEntryCounter(done => seen.push(done))
  for (let offset = 0; offset < archive.length; offset += chunkSize) {
    count(archive.subarray(offset, offset + chunkSize))
  }
  return seen
}

describe("zipEntryCounter", () => {
  it("counts each torrent of the server archive once, whatever the chunk size, and not the error report", () => {
    const archive = bytesOf(archiveWithSizedHeaders)
    for (let chunkSize = 1; chunkSize <= archive.length; chunkSize += 1) {
      expect(countInChunks(archive, chunkSize)).toEqual([1, 2])
    }
  })

  it("counts an entry only once all of its bytes arrived", () => {
    const archive = bytesOf(archiveWithSizedHeaders)
    const firstEntryEnd = 30 + new DataView(archive.buffer).getUint16(26, true) + new DataView(archive.buffer).getUint32(18, true)
    const seen: number[] = []
    const count = zipEntryCounter(done => seen.push(done))

    count(archive.subarray(0, firstEntryEnd - 1))
    expect(seen).toEqual([])
    count(archive.subarray(firstEntryEnd - 1, firstEntryEnd))
    expect(seen).toEqual([1])
  })

  it("counts nothing in an archive whose headers leave the sizes to a data descriptor", () => {
    expect(countInChunks(bytesOf(archiveWithDataDescriptors), 7)).toEqual([])
  })
})

describe("readZipCountingEntries", () => {
  it("returns every byte of the body as the Blob", async () => {
    const archive = bytesOf(archiveWithSizedHeaders)
    const seen: number[] = []
    const blob = await readZipCountingEntries(new Response(archive, { headers: { "Content-Type": "application/zip" } }), done => seen.push(done))

    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(archive)
    expect(blob.type).toBe("application/zip")
    expect(seen).toEqual([1, 2])
  })
})
