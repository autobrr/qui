/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { api, writeInFlight } from "@/lib/api"
import { failedRequests } from "@/lib/failed-requests"
import { server } from "@/test/msw/server"
import "@/i18n"

interface ProgressHandlers {
  onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null
  onload: (() => void) | null
}

class FakeXMLHttpRequest {
  static sent: FakeXMLHttpRequest[] = []
  method = ""
  url = ""
  withCredentials = false
  headers: Record<string, string> = {}
  body: unknown = null
  status = 0
  statusText = ""
  responseText = ""
  responseHeaders = ""
  upload: ProgressHandlers = { onprogress: null, onload: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  open(method: string, url: string) {
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value
  }

  send(body: unknown) {
    this.body = body
    FakeXMLHttpRequest.sent.push(this)
  }

  getAllResponseHeaders() {
    return this.responseHeaders
  }

  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total })
  }

  respond(status: number, body: unknown) {
    this.upload.onload?.()
    this.status = status
    this.responseText = JSON.stringify(body)
    this.responseHeaders = "content-type: application/json\r\n"
    this.onload?.()
  }
}

const sent = { id: "r1", submissionId: "s", title: "t", sentAt: "2026-11-19T09:00:00Z", status: "received", text: "x" }

async function lastRequest() {
  await vi.waitFor(() => expect(FakeXMLHttpRequest.sent).toHaveLength(1))
  return FakeXMLHttpRequest.sent[0]
}

beforeEach(() => {
  sessionStorage.clear()
  FakeXMLHttpRequest.sent = []
  vi.stubGlobal("XMLHttpRequest", FakeXMLHttpRequest)
})

describe("problem report upload progress", () => {
  it("reports the share of the image that reached qui, with the headers and credentials of the fetch call", async () => {
    const fractions: number[] = []
    const call = api.sendProblemReport({} as never, { anonymous: true }, new Blob(["png"]), (fraction) => fractions.push(fraction))

    const request = await lastRequest()
    expect(request.method).toBe("POST")
    expect(request.url).toMatch(/\/api\/problem-reports$/)
    expect(request.withCredentials).toBe(true)
    expect(request.headers["x-requested-with"]).toBe("XMLHttpRequest")
    expect(request.body).toBeInstanceOf(FormData)
    expect(writeInFlight()).toBe(true)

    request.progress(30, 120)
    request.progress(90, 120)
    request.respond(200, sent)

    await expect(call).resolves.toEqual(sent)
    expect(fractions).toEqual([0.25, 0.75, 1])
    expect(writeInFlight()).toBe(false)
  })

  it("throws the error that qui answers and keeps it as a failed request", async () => {
    const call = api.sendProblemReport({} as never, { anonymous: true }, new Blob(["png"]), () => {})

    ;(await lastRequest()).respond(413, { error: "too_large" })

    await expect(call).rejects.toThrow("too_large")
    await vi.waitFor(() => {
      expect(failedRequests().at(-1)).toMatchObject({ method: "POST", path: "/api/problem-reports", status: 413, error: "too_large" })
    })
  })

  it("rejects when the upload gets no answer", async () => {
    sessionStorage.setItem("qui_sso_recovery_attempted", "1")
    const call = api.sendProblemReport({} as never, { anonymous: true }, new Blob(["png"]), () => {})

    ;(await lastRequest()).onerror?.()

    await expect(call).rejects.toThrow("Failed to fetch")
    expect(failedRequests().at(-1)).toMatchObject({ method: "POST", path: "/api/problem-reports", status: undefined })
  })

  it("sends a report without an image through fetch", async () => {
    server.use(http.post("*/api/problem-reports", () => HttpResponse.json(sent)))

    await expect(api.sendProblemReport({} as never, { anonymous: true }, undefined, () => {})).resolves.toEqual(sent)
    expect(FakeXMLHttpRequest.sent).toHaveLength(0)
  })
})
