/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cachedBackground } from "@/lib/theme-storage"
import { oklchToHex } from "./oklchToHex"

function updateManifestThemeColor(color: string, isDark: boolean): void {
  let themeColorMeta = document.querySelector("meta[name=\"theme-color\"]")
  if (!themeColorMeta) {
    themeColorMeta = document.createElement("meta")
    themeColorMeta.setAttribute("name", "theme-color")
    document.head.appendChild(themeColorMeta)
  }
  themeColorMeta.setAttribute("content", color)

  let colorSchemeMeta = document.querySelector("meta[name=\"color-scheme\"]")
  if (!colorSchemeMeta) {
    colorSchemeMeta = document.createElement("meta")
    colorSchemeMeta.setAttribute("name", "color-scheme")
    document.head.appendChild(colorSchemeMeta)
  }
  colorSchemeMeta.setAttribute("content", isDark ? "dark" : "light")

  let appleStatusBarMeta = document.querySelector("meta[name=\"apple-mobile-web-app-status-bar-style\"]")
  if (!appleStatusBarMeta) {
    appleStatusBarMeta = document.createElement("meta")
    appleStatusBarMeta.setAttribute("name", "apple-mobile-web-app-status-bar-style")
    document.head.appendChild(appleStatusBarMeta)
  }
  appleStatusBarMeta.setAttribute("content", isDark ? "black-translucent" : "default")
}

let launchImageColor = ""

function writeStartupLink(orientation: "portrait" | "landscape", width: number, height: number, ratio: number, color: string): void {
  const w = orientation === "portrait" ? Math.min(width, height) : Math.max(width, height)
  const h = orientation === "portrait" ? Math.max(width, height) : Math.min(width, height)
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  const context = canvas.getContext("2d")
  if (!context) return
  context.fillStyle = color
  context.fillRect(0, 0, canvas.width, canvas.height)

  const selector = `link[rel="apple-touch-startup-image"][data-orientation="${orientation}"]`
  let link = document.querySelector<HTMLLinkElement>(selector)
  if (!link) {
    link = document.createElement("link")
    link.rel = "apple-touch-startup-image"
    link.dataset.orientation = orientation
    document.head.appendChild(link)
  }
  link.media = `(device-width: ${Math.min(width, height)}px) and (device-height: ${Math.max(width, height)}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: ${orientation})`
  link.href = canvas.toDataURL("image/png")
}

function updateLaunchImage(resolvedHex: string): void {
  if ((navigator as Navigator & { standalone?: boolean }).standalone !== false) return

  const raw = getComputedStyle(document.documentElement).backgroundColor.trim()
  const color = raw && raw !== "rgba(0, 0, 0, 0)" && raw !== "transparent" ? oklchToHex(raw) : resolvedHex
  if (!color || color === launchImageColor) return

  const { width, height } = window.screen
  const ratio = window.devicePixelRatio || 1
  writeStartupLink("portrait", width, height, ratio, color)
  writeStartupLink("landscape", width, height, ratio, color)
  launchImageColor = color
}

export function initializePWANativeTheme(): void {
  const updatePWATheme = () => {
    try {
      const currentThemeId = document.documentElement.getAttribute("data-theme")
      if (!currentThemeId) return

      const isDark = document.documentElement.classList.contains("dark")

      let backgroundColor = cachedBackground(isDark)

      if (!backgroundColor) {
        const rootStyles = getComputedStyle(document.documentElement)
        backgroundColor = rootStyles.getPropertyValue("--background").trim()
      }

      let themeColor = backgroundColor

      if (themeColor.includes("oklch") || themeColor.startsWith("rgb")) {
        themeColor = oklchToHex(themeColor)
      }

      if (!themeColor || themeColor === "") {
        themeColor = isDark ? "#0a0a0a" : "#fafafa"
      }

      updateManifestThemeColor(themeColor, isDark)
      updateLaunchImage(themeColor)
    } catch (error) {
      console.warn("Failed to update PWA theme color:", error)
    }
  }

  let scheduled = false
  const scheduleUpdate = () => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      updatePWATheme()
    })
  }

  themeChangeListener = scheduleUpdate

  window.addEventListener("themechange", themeChangeListener)

  themeObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.type === "attributes" &&
          (mutation.attributeName === "class" || mutation.attributeName === "data-theme")) {
        scheduleUpdate()
      }
    })
  })

  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-theme"],
  })

  scheduleUpdate()
}

let themeChangeListener: (() => void) | null = null
let themeObserver: MutationObserver | null = null
