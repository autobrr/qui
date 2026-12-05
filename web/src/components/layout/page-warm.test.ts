/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { writeClientSetting } from "@/lib/client-settings"
import { transferListQuery } from "@/lib/transfers-api"
import { GLOBAL_RULES_QUERY_KEY } from "@/lib/workflow-scope"
import { QueryClient } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: new Proxy({}, { get: () => () => Promise.resolve([]) }),
}))

import { warmAutomations, warmBackups, warmRss, warmTransfers } from "./page-warm"

const instances = [
  { id: 1, name: "one", isActive: true, connected: false },
  { id: 2, name: "two", isActive: true, connected: true },
  { id: 3, name: "three", isActive: false, connected: false },
]

function keysOf(client: QueryClient): string[] {
  return client.getQueryCache().findAll().map(query => JSON.stringify(query.queryKey))
}

function clientWithInstances(): QueryClient {
  const client = new QueryClient()
  client.setQueryData(["instances"], instances)
  return client
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { headers: { "Content-Type": "application/json" } }))))
})

describe("page warm-up", () => {
  it("asks nothing about an instance before the instance list is known", () => {
    const client = new QueryClient()

    warmBackups(client)
    warmRss(client)
    warmAutomations(client)

    expect(keysOf(client)).toEqual([JSON.stringify(GLOBAL_RULES_QUERY_KEY)])
  })

  it("loads the Backups of the instance that the user picked last", () => {
    writeClientSetting("qui-selected-instance-backups", 1, value => JSON.stringify(value))
    const client = clientWithInstances()

    warmBackups(client)

    const keys = keysOf(client).filter(key => key !== JSON.stringify(["instances"]))
    expect(keys).toHaveLength(2)
    expect(keys.every(key => key.includes("1"))).toBe(true)
  })

  it("loads the RSS feeds and rules of the first connected instance when no pick is saved", () => {
    const client = clientWithInstances()

    warmRss(client)

    const keys = keysOf(client).filter(key => key !== JSON.stringify(["instances"]))
    expect(keys).toHaveLength(2)
    expect(keys.every(key => key.includes("2"))).toBe(true)
  })

  it("loads the Global workflows, and the workflows of the active instances only", () => {
    const client = clientWithInstances()

    warmAutomations(client)

    const keys = keysOf(client).filter(key => key !== JSON.stringify(["instances"]))
    expect(keys).toHaveLength(5)
    expect(keys).toContain(JSON.stringify(GLOBAL_RULES_QUERY_KEY))
    expect(keys.some(key => key.includes("3"))).toBe(false)
  })

  it("loads the Transfers list of the saved filter, and the Shares list for the Shares tab", () => {
    writeClientSetting("qui-list-filter:transfers", "failed", value => JSON.stringify(value))
    const transfers = new QueryClient()
    warmTransfers(transfers, undefined)
    expect(keysOf(transfers)).toEqual([JSON.stringify(transferListQuery("failed", 0).queryKey)])

    const shares = new QueryClient()
    warmTransfers(shares, "shares")
    expect(keysOf(shares)).toHaveLength(1)
    expect(keysOf(shares)[0]).not.toContain("transfers")
  })
})
