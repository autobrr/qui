/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { releaseImageUrls } from "./release-notes"

const images = new Map<string, HTMLImageElement>()

function releaseImage(url: string): HTMLImageElement {
  const loaded = images.get(url)
  if (loaded) return loaded
  const image = new Image()
  image.addEventListener("error", () => images.delete(url), { once: true })
  image.src = url
  images.set(url, image)
  return image
}

export function preloadReleaseImages(body: string) {
  const urls = new Set(releaseImageUrls(body))
  for (const url of images.keys()) if (!urls.has(url)) images.delete(url)
  for (const url of urls) releaseImage(url)
}

export function showReleaseImage(container: HTMLElement, url: string, alt: string) {
  const cached = releaseImage(url)
  const shownElsewhere = cached.isConnected && cached.parentNode !== container
  const image = shownElsewhere ? Object.assign(new Image(), { src: url }) : cached
  image.alt = alt
  image.className = "block w-full"
  container.replaceChildren(image)
}
