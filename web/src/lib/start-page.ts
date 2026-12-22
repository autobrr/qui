/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export function isStartPageRequest({ request, url }: { request: Request; url: URL }): boolean {
  if (request.mode !== "navigate") return false
  if (url.searchParams.has("qui-sw-bypass")) return false
  const scopePath = new URL("./", self.location.href).pathname
  if (!url.pathname.startsWith(scopePath)) return false
  const rel = url.pathname.slice(scopePath.length).replace(/\/+$/, "")
  if (rel === "") return true
  const first = rel.split("/")[0]
  return [
    "dashboard",
    "instances",
    "automations",
    "backups",
    "cross-seed",
    "rss",
    "search",
    "settings",
    "statistics",
    "transfers",
    "add",
  ].includes(first)
}

export async function startPageFromCache({ request }: { request: Request }): Promise<Response> {
  const saved = await caches.match(new URL("./", self.location.href).href, { ignoreSearch: true })
  if (saved) return saved
  return fetch(request)
}
