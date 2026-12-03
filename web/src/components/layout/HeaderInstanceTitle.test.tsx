/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { leaveKonamiEgg, useKonamiEggOn } from "@/lib/konami-egg"
import type { InstanceResponse } from "@/types"

const themeState = vi.hoisted(() => ({ theme: "minimal" }))

vi.mock("@/hooks/useTheme", () => ({ useTheme: () => themeState }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...props }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={to.replace("$instanceId", params?.instanceId ?? "")} {...props}>{children}</a>
  ),
}))

import { HeaderInstanceTitle } from "./HeaderInstanceTitle"

function instance(id: number, name: string): InstanceResponse {
  return { id, name, isActive: true, connected: true } as InstanceResponse
}

function renderTitle(activeInstances: InstanceResponse[], instanceName: string) {
  return render(
    <HeaderInstanceTitle
      instanceName={instanceName}
      activeInstances={activeInstances}
      selectedInstanceId={-1}
      isAllInstancesRoute
      effectiveUnifiedInstanceIds={activeInstances.map(i => i.id)}
      onResetUnifiedScope={() => {}}
      onToggleUnifiedScopeInstance={() => {}}
    />
  )
}

const ONE_INSTANCE = [instance(1, "main")]
const TWO_INSTANCES = [instance(1, "main"), instance(2, "spare")]

let lastClickAt = 0

function clickLogo(times: number, gapMs: number) {
  lastClickAt += 10_000
  for (let click = 0; click < times; click += 1) {
    lastClickAt += gapMs
    const event = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(event, "timeStamp", { value: lastClickAt })
    fireEvent(screen.getByTestId("header-logo"), event)
  }
}

afterEach(() => {
  act(() => leaveKonamiEgg())
  cleanup()
})

describe("HeaderInstanceTitle", () => {
  it("shows the only enabled instance as a title, with no menu", () => {
    const { container } = renderTitle([instance(1, "main")], "main")

    expect(screen.getByRole("heading").textContent).toBe("main")
    expect(container.querySelector("[aria-haspopup]")).toBeNull()
  })

  it("opens a menu when more than one instance is enabled", () => {
    renderTitle([instance(1, "main"), instance(2, "spare")], "Unified")

    expect(screen.getByRole("button", { name: /Unified/ }).getAttribute("aria-haspopup")).toBe("menu")
    expect(screen.queryByRole("heading")).toBeNull()
  })

  it("opens the instance menu from the name, and not from the logo", () => {
    renderTitle(TWO_INSTANCES, "Unified")

    fireEvent.pointerDown(screen.getByTestId("header-logo"), { button: 0, ctrlKey: false })
    expect(screen.queryByRole("menu")).toBeNull()

    fireEvent.pointerDown(screen.getByRole("button", { name: /Unified/ }), { button: 0, ctrlKey: false })
    expect(screen.getByRole("menu")).toBeTruthy()
  })

  it.each([
    { outcome: "turns the Konami egg on", clicks: "seven quick clicks", times: 7, gapMs: 100, title: "beside a title", instances: ONE_INSTANCE, on: true },
    { outcome: "turns the Konami egg on", clicks: "seven quick clicks", times: 7, gapMs: 100, title: "beside the instance menu", instances: TWO_INSTANCES, on: true },
    { outcome: "leaves the Konami egg off", clicks: "six quick clicks", times: 6, gapMs: 100, title: "beside a title", instances: ONE_INSTANCE, on: false },
    { outcome: "leaves the Konami egg off", clicks: "seven slow clicks", times: 7, gapMs: 700, title: "beside a title", instances: ONE_INSTANCE, on: false },
  ])("$outcome after $clicks on the logo $title", ({ times, gapMs, instances, on }) => {
    const egg = renderHook(() => useKonamiEggOn())
    renderTitle(instances, "Unified")

    clickLogo(times, gapMs)

    expect(egg.result.current).toBe(on)
  })
})
