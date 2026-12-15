/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it } from "vitest"

import { patchCache, patchCaches } from "../optimistic"

describe("patchCache", () => {
  it("writes the patch at once to that key alone and restores the old value on rollback", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["rules", 1], [{ id: 1, enabled: false }])
    queryClient.setQueryData(["rules", 1, "runs"], { total: 4 })

    const rollback = await patchCache<{ id: number; enabled: boolean }[]>(queryClient, ["rules", 1], (rules) => rules.map((rule) => ({ ...rule, enabled: true })))

    expect(queryClient.getQueryData(["rules", 1])).toEqual([{ id: 1, enabled: true }])
    expect(queryClient.getQueryData(["rules", 1, "runs"])).toEqual({ total: 4 })
    rollback()
    expect(queryClient.getQueryData(["rules", 1])).toEqual([{ id: 1, enabled: false }])
  })

  it("leaves a key with no data alone", async () => {
    const queryClient = new QueryClient()

    const rollback = await patchCache<number[]>(queryClient, ["rules", 2], (rules) => [...rules, 1])
    rollback()

    expect(queryClient.getQueryData(["rules", 2])).toBeUndefined()
  })

  it("leaves a key that holds null alone", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["rules", 3], null)

    const rollback = await patchCache<number[]>(queryClient, ["rules", 3], (rules) => [...rules, 1])
    rollback()

    expect(queryClient.getQueryData(["rules", 3])).toBeNull()
  })
})

describe("patchCaches", () => {
  it("patches every page under the prefix and restores each on rollback", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["transfers", "list", 0], [1, 2])
    queryClient.setQueryData(["transfers", "list", 1], [3])

    const rollback = await patchCaches<number[]>(queryClient, ["transfers", "list"], (rows) => rows.filter((row) => row !== 2))

    expect(queryClient.getQueryData(["transfers", "list", 0])).toEqual([1])
    expect(queryClient.getQueryData(["transfers", "list", 1])).toEqual([3])
    rollback()
    expect(queryClient.getQueryData(["transfers", "list", 0])).toEqual([1, 2])
  })

  it("skips a page that holds null and keeps what a refetch puts there when the others roll back", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["transfers", "list", 0], null)
    queryClient.setQueryData(["transfers", "list", 1], [2, 3])

    const rollback = await patchCaches<number[]>(queryClient, ["transfers", "list"], (rows) => rows.filter((row) => row !== 2))
    expect(queryClient.getQueryData(["transfers", "list", 1])).toEqual([3])

    queryClient.setQueryData(["transfers", "list", 0], [1])
    rollback()
    expect(queryClient.getQueryData(["transfers", "list", 0])).toEqual([1])
    expect(queryClient.getQueryData(["transfers", "list", 1])).toEqual([2, 3])
  })
})
