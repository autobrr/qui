/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, expect, it } from "vitest"
import { changeLanguage, initI18n } from "@/i18n"
import { useGazelleLookupText } from "@/hooks/useGazelleLookupText"
import type { CrossSeedGazelleLookup } from "@/types"

const ops: CrossSeedGazelleLookup = { site: "orpheus.network", name: "Orpheus (API)", shortName: "Orpheus", indexerId: -1002, status: "failed" }

beforeEach(async () => {
  await initI18n()
  await changeLanguage("en")
})

function lookupText() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useGazelleLookupText(), { wrapper }).result.current
}

it("names the HTTP status of a server error", () => {
  expect(lookupText()({ ...ops, reason: "server_error", httpStatus: 502, detail: "the site returned server error 502" })).toBe("failed: the site returned a server error (502)")
})

it("translates a missed search in the selected language", async () => {
  await changeLanguage("de")
  const text = lookupText()
  expect(text({ ...ops, status: "no_match", detail: "audio track count mismatch" })).toBe("Anzahl der Audiotitel stimmt nicht überein")
  expect(text({ ...ops, status: "no_match", detail: "unknown future reason" })).toBe("kein Treffer")
})
