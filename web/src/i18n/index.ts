/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { writeRaw } from "@/lib/client-settings"
import { spreadsheetPostProcessor } from "@/lib/spreadsheet-disguise"
import i18n, { type ResourceKey, type ResourceLanguage } from "i18next"
import { initReactI18next } from "react-i18next"

const enModules = import.meta.glob("./locales/en/*.json", { eager: true, import: "default" }) as Record<string, ResourceKey>
const lazyLoaders = import.meta.glob("./locales/**/*.json", { import: "default" }) as Record<string, () => Promise<ResourceKey>>

function parseLocalePath(path: string): { lng: string, ns: string } | null {
  const match = path.match(/\.\/locales\/([^/]+)\/([^/]+)\.json$/)
  return match ? { lng: match[1], ns: match[2] } : null
}

const enResources: ResourceLanguage = {}
for (const [path, module] of Object.entries(enModules)) {
  const parsed = parseLocalePath(path)
  if (parsed) enResources[parsed.ns] = module
}

const namespaceLoaders: Record<string, Record<string, () => Promise<ResourceKey>>> = {}
for (const [path, loader] of Object.entries(lazyLoaders)) {
  const parsed = parseLocalePath(path)
  if (parsed && parsed.lng !== "en") {
    (namespaceLoaders[parsed.lng] ??= {})[parsed.ns] = loader
  }
}

const loadedLanguages = new Set<string>(["en"])

export async function loadLanguageResources(lng: string): Promise<void> {
  if (loadedLanguages.has(lng)) return
  const loaders = namespaceLoaders[lng]
  if (!loaders) return
  const bundles = await Promise.all(
    Object.entries(loaders).map(async ([ns, load]) => [ns, await load()] as const)
  )
  for (const [ns, data] of bundles) {
    i18n.addResourceBundle(lng, ns, data, true, true)
  }
  loadedLanguages.add(lng)
}

export const supportedLanguages = ["en", "uk", "zh-CN", "zh-TW", "fr", "de", "cs", "it", "ko", "pt-BR", "ca"] as const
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
}

function isAppLanguage(value: string | null): value is AppLanguage {
  return value !== null && supportedLanguages.includes(value as AppLanguage)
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

i18n.use(initReactI18next).use(spreadsheetPostProcessor).init({
  resources: { en: enResources },
  lng: getStoredLanguage() ?? detectBrowserLanguage() ?? "en",
  fallbackLng: "en",
  defaultNS: "common",
  ns: [...namespaces],
  postProcess: ["spreadsheetDisguise"],
  interpolation: {
    escapeValue: false,
  },
})

window.addEventListener("themechange", () => {
  i18n.emit("languageChanged", i18n.language)
})

export async function initI18n(): Promise<typeof i18n> {
  const active = i18n.language
  if (active && active !== "en" && !loadedLanguages.has(active)) {
    await loadLanguageResources(active)
    await i18n.changeLanguage(active)
  }
  return i18n
}

export default i18n
