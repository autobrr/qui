/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const html = readFileSync(resolve(webRoot, "index.html"), "utf8")
const css = readFileSync(resolve(webRoot, "src", "index.css"), "utf8")

function toMilliseconds(value: string): number {
  const match = value.match(/^(\d+(?:\.\d+)?)(ms|s)$/)
  if (!match) throw new Error(`not a CSS time: ${value}`)
  return Number(match[1]) * (match[2] === "s" ? 1000 : 1)
}

describe("boot shell in index.html", () => {
  it("waits as long as a page loader before it shows", () => {
    const loadingDelay = css.match(/--loading-delay:\s*([\d.]+m?s)\s*;/)?.[1]
    const bootDelay = html.match(/#boot-shell\s*\{[^}]*animation:\s*boot-shell-appear\s+[\d.]+m?s\s+\S+\s+([\d.]+m?s)/)?.[1]
    if (!loadingDelay) throw new Error("src/index.css lost --loading-delay")
    if (!bootDelay) throw new Error("index.html lost the boot-shell-appear animation of #boot-shell")
    expect(
      toMilliseconds(bootDelay),
      `the delay of #boot-shell in index.html must equal --loading-delay in src/index.css (${loadingDelay}): change both`
    ).toBe(toMilliseconds(loadingDelay))
  })
})
