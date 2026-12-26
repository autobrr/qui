/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { writeRaw } from "@/lib/client-settings"
import { isSpreadsheetDisguiseActive, spreadsheetPostProcessor } from "@/lib/spreadsheet-disguise"
import i18n, { type BackendModule, type ResourceKey, type ResourceLanguage } from "i18next"
import { initReactI18next } from "react-i18next"
import enAuth from "./locales/en/auth.json"
import enCommon from "./locales/en/common.json"
import enDashboard from "./locales/en/dashboard.json"

const lazyLoaders = import.meta.glob<ResourceKey>("./locales/**/*.json", { import: "default" })

function parseLocalePath(path: string): { lng: string, ns: string } | null {
  const match = path.match(/\.\/locales\/([^/]+)\/([^/]+)\.json$/)
  return match ? { lng: match[1], ns: match[2] } : null
}

const namespaceLoaders: Record<string, Record<string, () => Promise<ResourceKey>>> = {}
for (const [path, loader] of Object.entries(lazyLoaders)) {
  const parsed = parseLocalePath(path)
  if (parsed) {
    (namespaceLoaders[parsed.lng] ??= {})[parsed.ns] = loader
  }
}

const enCoreResources: ResourceLanguage = {
  common: enCommon,
  dashboard: enDashboard,
  auth: enAuth,
}

const loadedBundles = new Set<string>(["en:common", "en:dashboard", "en:auth"])
const inflightBundles = new Map<string, Promise<void>>()

async function loadBundle(lng: string, ns: string): Promise<void> {
  const key = `${lng}:${ns}`
  if (loadedBundles.has(key)) return
  const existing = inflightBundles.get(key)
  if (existing) return existing
  const loader = namespaceLoaders[lng]?.[ns]
  if (!loader) {
    loadedBundles.add(key)
    return
  }
  const task = loader()
    .then((data) => {
      i18n.addResourceBundle(lng, ns, data, true, true)
      loadedBundles.add(key)
    })
    .finally(() => {
      inflightBundles.delete(key)
    })
  inflightBundles.set(key, task)
  return task
}

export async function ensureNamespaces(nsList: readonly string[], lng = i18n.language): Promise<void> {
  const targets: Promise<void>[] = []
  for (const ns of nsList) {
    targets.push(loadBundle("en", ns))
    if (lng && lng !== "en") targets.push(loadBundle(lng, ns))
  }
  await Promise.allSettled(targets)
}

export async function loadLanguageResources(lng: string): Promise<void> {
  const loaders = namespaceLoaders[lng]
  if (!loaders) return
  await Promise.all(Object.keys(loaders).map(ns => loadBundle(lng, ns)))
}

export const supportedLanguages = ["en", "uk", "zh-CN", "zh-TW", "fr", "de", "cs", "it", "ko", "pt-BR", "ca", "es"] as const
export type AppLanguage = (typeof supportedLanguages)[number]
const LANGUAGE_STORAGE_KEY = "qui.language"

export const languageNames: Record<AppLanguage, string> = {
  en: "English",
  uk: "Українська",
  "zh-CN": "\u7B80\u4F53\u4E2D\u6587",
  "zh-TW": "\u7E41\u9AD4\u4E2D\u6587",
  fr: "Français",
  de: "Deutsch",
  cs: "Čeština",
  it: "Italiano",
  ko: "한국어",
  "pt-BR": "Português Brasileiro",
  ca: "Català",
  es: "Español",
}

function isAppLanguage(value: string | null): value is AppLanguage {
  return value !== null && supportedLanguages.some(lang => lang === value)
}

function detectBrowserLanguage(): AppLanguage | null {
  const browserLanguages = navigator.languages ?? [navigator.language]
  for (const lang of browserLanguages) {
    if (isAppLanguage(lang)) return lang
    if (/^zh-(hant|hk|mo)\b/i.test(lang)) return "zh-TW"
    const prefix = lang.split("-")[0]
    const match = supportedLanguages.find((s) => s === prefix || s.startsWith(`${prefix}-`))
    if (match) return match
  }
  return null
}

function getStoredLanguage(): AppLanguage | null {
  try {
    const storedLanguage = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return isAppLanguage(storedLanguage) ? storedLanguage : null
  } catch (error) {
    console.error("Failed to read language preference from localStorage:", error)
    return null
  }
}

function persistLanguage(lng: AppLanguage) {
  writeRaw(LANGUAGE_STORAGE_KEY, lng)
}

let latestLanguageRequest = 0
let languageLoading = false

export function isLanguageLoading() {
  return languageLoading
}

export async function changeLanguage(lng: AppLanguage) {
  persistLanguage(lng)
  const requestId = ++latestLanguageRequest
  languageLoading = true
  try {
    await loadLanguageResources(lng)
    if (requestId !== latestLanguageRequest) return
    return await i18n.changeLanguage(lng)
  } finally {
    if (requestId === latestLanguageRequest) languageLoading = false
  }
}

export const namespaces = [
  "common",
  "auth",
  "settings",
  "torrents",
  "dashboard",
  "crossseed",
  "rss",
  "search",
  "instances",
  "automations",
  "transfers",
  "shares",
] as const

const initialEnResources = import.meta.env.MODE === "test"
  ? Object.fromEntries(
    await Promise.all(
      namespaces.map(async (ns) => [ns, await namespaceLoaders.en[ns]()])
    )
  )
  : enCoreResources

let backendReady = false

const dynamicBackend: BackendModule = {
  type: "backend",
  init() {},
  read(language, namespace, callback) {
    if (!backendReady) {
      callback(null, false)
      return
    }
    const loader = namespaceLoaders[language]?.[namespace]
    if (!loader) {
      callback(null, {})
      return
    }
    loader()
      .then((data) => {
        loadedBundles.add(`${language}:${namespace}`)
        callback(null, data)
      })
      .catch((error) => {
        callback(error instanceof Error ? error : new Error(String(error)), false)
      })
  },
}

i18n.use(dynamicBackend).use(initReactI18next).use(spreadsheetPostProcessor).init({
  initAsync: false,
  resources: { en: initialEnResources },
  partialBundledLanguages: true,
  lng: getStoredLanguage() ?? detectBrowserLanguage() ?? "en",
  fallbackLng: "en",
  defaultNS: "common",
  ns: import.meta.env.MODE === "test" ? [...namespaces] : ["common", "dashboard", "auth"],
  postProcess: ["spreadsheetDisguise"],
  interpolation: {
    escapeValue: false,
  },
  react: {
    useSuspense: false,
  },
})
backendReady = true

let lastSpreadsheetDisguise = isSpreadsheetDisguiseActive()
window.addEventListener("themechange", () => {
  const next = isSpreadsheetDisguiseActive()
  if (next === lastSpreadsheetDisguise) return
  lastSpreadsheetDisguise = next
  i18n.emit("languageChanged", i18n.language)
})

function routeNamespacesForPath(pathname: string): string[] {
  const base = ["common", "dashboard", "auth"]
  if (pathname.includes("/instances") || pathname.includes("/add")) return [...base, "torrents", "instances"]
  if (pathname.includes("/settings")) return [...base, "settings", "instances", "torrents", "shares"]
  if (pathname.includes("/automations")) return [...base, "automations", "torrents", "instances"]
  if (pathname.includes("/cross-seed")) return [...base, "crossseed", "instances"]
  if (pathname.includes("/rss")) return [...base, "rss", "torrents"]
  if (pathname.includes("/search")) return [...base, "search", "torrents"]
  if (pathname.includes("/transfers")) return [...base, "transfers", "shares"]
  if (pathname.includes("/backups")) return [...base, "instances"]
  return base
}

export function initI18n(): typeof i18n | Promise<typeof i18n> {
  const active = i18n.language
  if (import.meta.env.MODE === "test") {
    return (async () => {
      await loadLanguageResources("en")
      if (active && active !== "en") {
        await loadLanguageResources(active)
        await i18n.changeLanguage(active)
      }
      return i18n
    })()
  }
  const initialNs = routeNamespacesForPath(typeof window !== "undefined" ? window.location.pathname : "/")
  const needsAsync = active !== "en" || initialNs.some(ns => !loadedBundles.has(`en:${ns}`))
  if (!needsAsync) return i18n
  return (async () => {
    await ensureNamespaces(initialNs, active)
    if (active && active !== "en") {
      await i18n.changeLanguage(active)
    }
    return i18n
  })()
}

export default i18n
