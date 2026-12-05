/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"

import { api, writeInFlight } from "@/lib/api"
import { server } from "@/test/msw/server"

function heldResponse() {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let reached = () => {}
  const arrived = new Promise<void>((resolve) => { reached = resolve })
  const answer = async () => {
    reached()
    await held
    return HttpResponse.json({})
  }
  return { answer, arrived, release }
}

describe("writeInFlight", () => {
  it("counts a write until the server answers", async () => {
    const response = heldResponse()
    server.use(http.post("*/api/probe", response.answer))

    const request = api.request("/probe", { method: "POST" })
    await response.arrived
    expect(writeInFlight()).toBe(true)

    response.release()
    await request
    expect(writeInFlight()).toBe(false)
  })

  it("counts a write that fails until it has failed", async () => {
    server.use(http.post("*/api/probe", () => HttpResponse.error()))

    await expect(api.request("/probe", { method: "POST" })).rejects.toThrow()

    expect(writeInFlight()).toBe(false)
  })

  it("does not count a read", async () => {
    const response = heldResponse()
    server.use(http.get("*/api/probe", response.answer))

    const request = api.request("/probe")
    await response.arrived
    expect(writeInFlight()).toBe(false)

    response.release()
    await request
  })
})
