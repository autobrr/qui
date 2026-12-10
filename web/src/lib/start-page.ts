/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export function isStartPageRequest({ request, url }: { request: Request; url: URL }): boolean {
  if (request.mode !== "navigate") return false
  const notThePage = [/\/api(?:\/|$)/, /\/proxy(?:\/|$)/, /\/cdn-cgi(?:\/|$)/, /\/\.well-known(?:\/|$)/]
  return !notThePage.some((pattern) => pattern.test(url.pathname + url.search))
}

export async function startPageFromServer({ request }: { request: Request }): Promise<Response> {
  const serverWaitMs = 1000
  let waited: ReturnType<typeof setTimeout> | undefined
  const fromServer = fetch(request).then(async (response) => {
    if (response.status >= 500) throw new Error(`The server answered ${response.status} for the start page`)
    await response.clone().arrayBuffer()
    return response
  })
  fromServer.catch(() => {})
  const tooLate = new Promise<never>((_, reject) => {
    waited = setTimeout(() => reject(new Error("The server did not answer for the start page in time")), serverWaitMs)
  })
  try {
    return await Promise.race([fromServer, tooLate])
  } catch (error) {
    const saved = await caches.match(new URL("./", self.location.href).href, { ignoreSearch: true })
    if (!saved) throw error
    return saved
  } finally {
    clearTimeout(waited)
  }
}
