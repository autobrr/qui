/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import experimentalSource from "../../../internal/experimental/experimental.go?raw"
import appSource from "./app.ts?raw"

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
}

function webExperimentalFeatures(source: string): string[] {
  const declared = /export type ExperimentalFeature =((?:\s*\|?\s*"[^"]+")+)/.exec(stripComments(source))
  if (!declared) {
    throw new Error("ExperimentalFeature moved out of web/src/types/app.ts")
  }
  return [...declared[1].matchAll(/"([^"]+)"/g)].map(match => match[1]).sort()
}

function goExperimentalFeatures(source: string): string[] {
  const uncommented = stripComments(source)
  const constants = new Map<string, string>()
  for (const match of uncommented.matchAll(/\b([A-Za-z_]\w*)\s+Feature\s*=\s*"([^"]+)"/g)) {
    constants.set(match[1], match[2])
  }

  const knownBlock = /var\s+known\s*=\s*\[\]Feature\s*\{([\s\S]*?)\}/.exec(uncommented)
  if (!knownBlock) {
    throw new Error("known moved out of internal/experimental/experimental.go")
  }

  const features: string[] = []
  for (const entry of knownBlock[1].split(",")) {
    const token = entry.trim()
    if (!token) continue
    const literal = /^"([^"]+)"$/.exec(token)
    if (literal) {
      features.push(literal[1])
      continue
    }
    const value = constants.get(token)
    if (value === undefined) {
      throw new Error(`Unknown Go Feature constant in known: ${token}`)
    }
    features.push(value)
  }
  return features.sort()
}

describe("ExperimentalFeature", () => {
  it("names every known Go experimental feature", () => {
    expect(webExperimentalFeatures(appSource)).toEqual(goExperimentalFeatures(experimentalSource))
  })
})
