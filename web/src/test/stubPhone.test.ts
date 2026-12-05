/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  MOBILE_QUERY,
  NARROW_PHONE_QUERY,
  SIDEWAYS_PHONE_QUERY,
  useIsMobile,
  useIsPhone,
  useMediaQuery
} from "@/hooks/useMediaQuery"
import { stubPhone } from "./stubPhone"

describe("stubPhone", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("upright phone matches both narrow-phone and mobile breakpoints monotonically", () => {
    stubPhone("upright")

    expect(renderHook(() => useMediaQuery(NARROW_PHONE_QUERY)).result.current).toBe(true)
    expect(renderHook(() => useMediaQuery(MOBILE_QUERY)).result.current).toBe(true)
    expect(renderHook(() => useMediaQuery(SIDEWAYS_PHONE_QUERY)).result.current).toBe(false)
    expect(renderHook(() => useIsPhone()).result.current).toBe(true)
    expect(renderHook(() => useIsMobile()).result.current).toBe(true)
  })

  it("sideways phone matches phone but not narrow-phone or mobile", () => {
    stubPhone("sideways")

    expect(renderHook(() => useMediaQuery(SIDEWAYS_PHONE_QUERY)).result.current).toBe(true)
    expect(renderHook(() => useMediaQuery(NARROW_PHONE_QUERY)).result.current).toBe(false)
    expect(renderHook(() => useMediaQuery(MOBILE_QUERY)).result.current).toBe(false)
    expect(renderHook(() => useIsPhone()).result.current).toBe(true)
    expect(renderHook(() => useIsMobile()).result.current).toBe(false)
  })

  it("desktop matches neither phone nor mobile breakpoints", () => {
    stubPhone("desktop")

    expect(renderHook(() => useIsPhone()).result.current).toBe(false)
    expect(renderHook(() => useIsMobile()).result.current).toBe(false)
  })
})
