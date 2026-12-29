/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { buildTorrentFieldRequest } from "@/lib/torrent-field-request"
import { describe, expect, it, vi } from "vitest"
import { createDemoFetch } from "./api"
import { createStore } from "./store"

const store = createStore({ seed: 3, counts: [30, 10] })
const fallback = vi.fn(async () => new Response("outside", { status: 200 }))
const fetch = createDemoFetch(store, "/demo/api", fallback as unknown as typeof globalThis.fetch)
const hash = () => store.instances[0].torrents[0].hash

describe("createDemoFetch", () => {
  it.each([
    ["GET", "/auth/me"],
    ["GET", "/instances"],
    ["GET", "/instances/1/capabilities"],
    ["GET", "/instances/1/preferences"],
    ["GET", "/instances/1/torrents?page=0&limit=5"],
    ["GET", "/torrents/cross-instance?instanceIds=1,2&limit=5"],
    ["GET", "/instances/1/categories"],
    ["GET", "/instances/1/tags"],
    ["GET", "/themes"],
    ["GET", "/themes/settings"],
    ["GET", "/client-settings"],
    ["GET", "/filter-views"],
    ["GET", "/tracker-icons"],
    ["GET", "/version"],
    ["GET", "/version/latest"],
  ])("%s %s answers JSON", async (method, path) => {
    const res = await fetch(`http://localhost/demo/api${path}`, { method })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/json")
    await expect(res.json()).resolves.toBeDefined()
  })

  it("offers no Restart and no Self-update", async () => {
    const res = await fetch("http://localhost/demo/api/version")
    await expect(res.json()).resolves.toMatchObject({ selfUpdate: false, restart: false })
  })

  it.each(["properties", "trackers", "files", "peers", "pieces", "webseeds"])("serves torrent %s", async (part) => {
    const res = await fetch(`http://localhost/demo/api/instances/1/torrents/${hash()}/${part}`)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toBeDefined()
  })

  it("lists with the same params the api client sends", async () => {
    const filters = encodeURIComponent(JSON.stringify({ status: ["completed"], categories: [], tags: [] }))
    const res = await fetch(`http://localhost/demo/api/instances/1/torrents?page=0&limit=3&sort=size&order=asc&filters=${filters}`)
    const body = await res.json()
    expect(body.torrents).toHaveLength(3)
    expect(body.torrents.every((t: { progress: number }) => t.progress === 1)).toBe(true)
    expect(body.counts.total).toBe(30)
  })

  it("mutates through bulk-action and answers 204", async () => {
    const h = hash()
    const res = await fetch("http://localhost/demo/api/instances/1/torrents/bulk-action", {
      method: "POST", body: JSON.stringify({ hashes: [h], action: "pause" }),
    })
    expect(res.status).toBe(204)
    expect(store.find(1, h)!.state).toMatch(/^stopped/)
  })

  it("copies fields for a selection", async () => {
    const h = hash()
    const res = await fetch("http://localhost/demo/api/instances/1/torrents/field", {
      method: "POST", body: JSON.stringify({ field: "hash", hashes: [h] }),
    })
    await expect(res.json()).resolves.toEqual({ values: [h], total: 1 })
  })

  it("counts the torrents that lack a copied identifier", async () => {
    const h = hash()
    const copy = async (field: string) => (await fetch("http://localhost/demo/api/instances/1/torrents/field", {
      method: "POST", body: JSON.stringify({ field, hashes: [h] }),
    })).json()
    await expect(copy("infohash_v1")).resolves.toEqual({ values: [h], total: 1, skipped: 0 })
    await expect(copy("qbittorrent_id")).resolves.toEqual({ values: [h], total: 1, skipped: 0 })
    await expect(copy("infohash_v2")).resolves.toEqual({ values: [], total: 0, skipped: 1 })
  })

  it("copies explicit Unified targets without a separate instance list", async () => {
    const targets = store.instances[1].torrents.slice(0, 2).map(t => ({ instanceId: 2, hash: t.hash }))
    const selection = buildTorrentFieldRequest({ isCrossInstance: true }, { targets, hashes: [] })
    const res = await fetch("http://localhost/demo/api/instances/0/torrents/field", {
      method: "POST", body: JSON.stringify({ field: "qbittorrent_id", ...selection }),
    })
    const result = await res.json()
    expect(result.values.sort()).toEqual(targets.map(t => t.hash).sort())
    expect(result).toMatchObject({ total: 2, skipped: 0 })
  })

  it("copies a Unified Select All request across instances except excluded rows", async () => {
    const selection = buildTorrentFieldRequest({ isCrossInstance: true, excludeTargets: [{ instanceId: 1, hash: hash() }] })
    const res = await fetch("http://localhost/demo/api/instances/0/torrents/field", {
      method: "POST", body: JSON.stringify({ field: "infohash_v1", ...selection }),
    })
    const result = await res.json()
    expect(result).toMatchObject({ total: 39, skipped: 0 })
    expect(result.values).not.toContain(hash())
    expect(result.values).toContain(store.instances[1].torrents[0].hash)
  })

  it("adds a torrent from a magnet form", async () => {
    const form = new FormData()
    form.set("urls", "magnet:?xt=urn:btih:abc&dn=fresh%20iso")
    form.set("category", "films")
    const res = await fetch("http://localhost/demo/api/instances/1/torrents", { method: "POST", body: form })
    await expect(res.json()).resolves.toMatchObject({ added: 1 })
    expect(store.instances[0].torrents[0].name).toBe("fresh iso")
  })

  it("routes the details writes and the speed toggle", async () => {
    const h = hash()
    const post = (path: string, body: unknown, method = "POST") => fetch(`http://localhost/demo/api${path}`, { method, body: JSON.stringify(body) })
    expect((await post(`/instances/1/torrents/${h}/files`, { indices: [0], priority: 7 }, "PUT")).status).toBe(204)
    expect(store.details(1, h)!.files[0].priority).toBe(7)
    expect((await post("/instances/1/torrents/add-peers", { hashes: [h], peers: ["1.2.3.4:5"] })).status).toBe(204)
    expect((await post("/instances/1/torrents/ban-peers", { peers: ["1.2.3.4:5"] })).status).toBe(204)
    expect(store.instances[0].bannedPeers.has("1.2.3.4:5")).toBe(true)
    const toggled = await post("/instances/1/alternative-speed-limits/toggle", null)
    await expect(toggled.json()).resolves.toEqual({ enabled: true })
  })

  it("keys trackers by domain like the real endpoint", async () => {
    const res = await fetch("http://localhost/demo/api/instances/1/trackers")
    const body = await res.json() as Record<string, string>
    expect(Object.keys(body).every(k => !k.includes("/"))).toBe(true)
    expect(Object.values(body).every(v => v.startsWith("https://"))).toBe(true)
  })

  it("lists unique tracker URLs and torrent counts for a domain", async () => {
    const trackersRes = await fetch("http://localhost/demo/api/instances/1/trackers")
    const trackers = await trackersRes.json() as Record<string, string>
    const [domain, expectedURL] = Object.entries(trackers)[0]

    const res = await fetch(`http://localhost/demo/api/instances/1/trackers/urls?domain=${encodeURIComponent(domain)}`)
    expect(res.status).toBe(200)
    const urls = await res.json() as Array<{ url: string; count: number }>
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.some(entry => entry.url === expectedURL && entry.count > 0)).toBe(true)

    const missing = await fetch("http://localhost/demo/api/instances/1/trackers/urls")
    expect(missing.status).toBe(400)
  })

  it("answers a miss with JSON 404, never HTML or a throw", async () => {
    const res = await fetch("http://localhost/demo/api/backups")
    expect(res.status).toBe(404)
    expect(res.headers.get("content-type")).toBe("application/json")
    await expect(res.json()).resolves.toEqual({ error: "not available in the demo" })
  })

  it("passes non-API requests to the real fetch", async () => {
    await fetch("http://localhost/demo/assets/x.js")
    expect(fallback).toHaveBeenCalledTimes(1)
  })
})
