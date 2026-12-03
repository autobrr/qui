/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"

import { APIError, api } from "@/lib/api"
import { server } from "@/test/msw/server"
import type { GlobalRunResult } from "@/types"

describe("api Global automations", () => {
  const lines: GlobalRunResult = {
    instances: [
      { instanceId: 1, instanceName: "main", status: "ran", activities: [] },
      { instanceId: 2, instanceName: "spare", status: "busy" },
    ],
  }

  it.each([
    ["every instance ran", 202],
    ["one instance did not run", 503],
  ])("gives the line of each instance when %s", async (_, status) => {
    server.use(http.post("*/api/automations/global/7/apply", () => HttpResponse.json(lines, { status })))

    expect(await api.applyGlobalAutomationNow(7)).toEqual(lines)
  })

  it("throws a 503 that has no line for each instance", async () => {
    server.use(http.post("*/api/automations/global/7/apply", () => HttpResponse.json({ error: "automations service not available" }, { status: 503 })))

    const error = await api.applyGlobalAutomationNow(7).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(APIError)
    expect(error).toHaveProperty("message", "automations service not available")
  })

  it("sends Preview and Dry run of a Global rule to the instance in the query", async () => {
    const seen: string[] = []
    server.use(
      http.post("*/api/automations/global/preview", ({ request }) => {
        seen.push(new URL(request.url).search)
        return HttpResponse.json({ totalMatches: 0, examples: [] })
      }),
      http.post("*/api/automations/global/dry-run", ({ request }) => {
        seen.push(new URL(request.url).search)
        return HttpResponse.json({ status: "dry-run-completed" }, { status: 202 })
      })
    )
    const rule = { name: "Global rule", conditions: { schemaVersion: "1" } }

    await api.previewGlobalAutomation(3, rule)
    await api.dryRunGlobalAutomation(4, rule)

    expect(seen).toEqual(["?instanceId=3", "?instanceId=4"])
  })
})
