/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readToastCenter, type RecentToast } from "@/lib/toast-center"
import type { BrowserErrorEntry } from "@/types"

const limit = 10
const maxAge = 5 * 60 * 1000
const components = new WeakMap<Error, string>()
const recent = new Map<string, { entry: BrowserErrorEntry; timer: number }>()
let startedAt: number | undefined

function messageText(text: string) {
  return text.slice(0, 2048).trim()
    .replace(/(?:\b[\w+.-]{1,24}:\/\/|magnet:\?|data:|blob:|\/\/)\S+/gi, url => url.match(/^https:\/\/react\.dev\/errors\/\d+/)?.[0] ?? "[URL]")
    .replace(/(^|[\s("'=])(?:\/|[a-z]:\\)\S+/gi, "$1[path]")
}

function frames(stack?: string) {
  const lines: string[] = []
  for (const line of stack?.slice(0, 16384).split("\n") ?? []) {
    const location = /(?:^|\/)([\w.-]{1,128}\.(?:mjs|[jt]sx?))(?:[?#].*)?:(\d{1,9}):(\d{1,9})\)?$/.exec(line)
    if (!location) continue
    const name = /^\s*(?:at )?([\w.$<>]{1,100})(?: \(|@)/.exec(line)?.[1]
    lines.push("  at " + (name ? name + " " : "") + location.slice(1).join(":"))
    if (lines.length === 10) break
  }
  return lines.join("\n")
}

export function browserErrorText(value: unknown): string {
  let message = ""
  try {
    if (typeof value === "string") return messageText(value)
    if (!(value instanceof Error)) return ""
    const title = value.message || value.name
    message = messageText(value.name && value.name !== "Error" && !title.startsWith(value.name) ? value.name + ": " + title : title)
    const componentStack = frames(components.get(value))
    return [message, frames(value.stack), componentStack && "React\n" + componentStack].filter(Boolean).join("\n")
  } catch {
    return message
  }
}

export function toastErrorText(toast: RecentToast) {
  if (toast.type !== "error") return ""
  return [toast.title, toast.description].map(browserErrorText).filter(Boolean).join("\n")
}

function forget(message: string) {
  window.clearTimeout(recent.get(message)?.timer)
  recent.delete(message)
}

function record(source: BrowserErrorEntry["source"], message: string) {
  if (startedAt === undefined || !message) return
  if (recent.has(message)) forget(message)
  const oldest = recent.keys().next().value
  if (recent.size === limit && oldest) forget(oldest)
  const entry = { source, time: new Date().toISOString(), message }
  recent.set(message, { entry, timer: window.setTimeout(() => forget(message), maxAge) })
}

export function recordRouteError(error: unknown, info: { componentStack?: string | null }) {
  if (error instanceof Error && info.componentStack) {
    if (recent.size) forget(browserErrorText(error))
    components.set(error, info.componentStack)
  }
  if (startedAt !== undefined) record("route", browserErrorText(error))
}

export function recentBrowserErrors(current?: string): BrowserErrorEntry[] {
  if (startedAt === undefined) return []
  const entries = Array.from(recent.values(), item => item.entry).reverse()
  const cutoff = Math.max(startedAt, Date.now() - maxAge)
  for (const toast of readToastCenter().recent) {
    if (toast.at < cutoff) continue
    const message = toastErrorText(toast)
    if (message) entries.push({ source: "toast", time: new Date(toast.at).toISOString(), message })
  }
  return entries
    .filter(({ message, time }) => Date.parse(time) >= cutoff && current !== message && !current?.startsWith(message + "\n"))
    .sort((a, b) => b.time.localeCompare(a.time))
    .slice(0, limit)
}

function captureConsole(method: "error" | "warn") {
  const original = console[method]
  const capture = (...args: unknown[]) => {
    original.apply(console, args)
    const message = typeof args[0] === "string" ? browserErrorText(args[0]) : ""
    let detail = ""
    for (const arg of args) {
      if (typeof arg !== "object") continue
      detail = browserErrorText(arg)
      if (detail) break
    }
    record(method === "error" ? "console.error" : "console.warn", [message, detail].filter(Boolean).join("\n"))
  }
  Reflect.set(console, method, capture)
  return () => {
    if (console[method] === capture) Reflect.set(console, method, original)
  }
}

function recordWindowError(event: ErrorEvent) {
  const error = browserErrorText(event.error)
  const location = event.filename && event.lineno ? frames(event.filename + ":" + event.lineno + ":" + event.colno) : ""
  record("error", error || [browserErrorText(event.message), location].filter(Boolean).join("\n"))
}

export function captureBrowserErrors() {
  startedAt = Date.now()
  const restoreError = captureConsole("error")
  const restoreWarn = captureConsole("warn")
  const rejection = (event: PromiseRejectionEvent) => record("unhandledrejection", browserErrorText(event.reason))
  window.addEventListener("error", recordWindowError)
  window.addEventListener("unhandledrejection", rejection)
  return () => {
    startedAt = undefined
    for (const message of recent.keys()) forget(message)
    restoreError()
    restoreWarn()
    window.removeEventListener("error", recordWindowError)
    window.removeEventListener("unhandledrejection", rejection)
  }
}
