/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { registerBuiltinThemes, type Theme } from "@/config/themes"
import { _resetClientSettingsForTests, applyServerSettings, seedAndMarkReady } from "@/lib/client-settings"
import { tapKonamiEgg } from "@/lib/konami-egg"
import { server } from "@/test/msw/server"
import { useThemeCatalog } from "./useThemeCatalog"

vi.mock("@/hooks/useBuiltinThemes", () => ({ useBuiltinThemes: () => undefined }))

function makeTheme(id: string, isPremium = false): Theme {
  return { id, name: id, isPremium, cssVars: { light: {}, dark: {} } }
}

const NO_CUSTOM_THEMES: Theme[] = []

function listedIds(result: { current: Theme[] }): string[] {
  return result.current.map((theme) => theme.id)
}

afterAll(() => {
  _resetClientSettingsForTests()
})

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  server.use(http.put("*/api/client-settings", () => HttpResponse.json({})))
  registerBuiltinThemes([makeTheme("minimal"), makeTheme("nord", true), makeTheme("phosphor", true)])
})

describe("useThemeCatalog", () => {
  it("lists the theme of the Konami egg from the moment the egg opens", () => {
    act(() => {
      applyServerSettings({})
      seedAndMarkReady({})
    })
    const { result } = renderHook(() => useThemeCatalog(NO_CUSTOM_THEMES))
    expect(listedIds(result)).toEqual(["minimal", "nord"])

    act(() => {
      for (let tap = 0; tap < 7; tap += 1) tapKonamiEgg(tap * 100)
    })

    expect(listedIds(result)).toEqual(["minimal", "nord", "phosphor"])
  })
})
