/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

const translation = vi.hoisted(() => ({ t: (key: string) => key }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => translation,
}))

vi.mock("@/hooks/useInstances", () => {
  const instances = { setInstanceStatus: vi.fn() }
  return { useInstances: () => instances }
})

vi.mock("@/components/instances/InstanceForm", () => ({
  InstanceForm: ({ open, onSuccess }: { open: boolean; onSuccess: () => void }) => open ? <button type="button" onClick={onSuccess}>instance form</button> : null,
}))

import { NoActiveInstance } from "./AddRouteStates"

describe("NoActiveInstance", () => {
  it("adds the first instance in place, so the link that opened qui still waits on this page", () => {
    render(<NoActiveInstance instances={[]} onCancel={() => {}} />)

    expect(screen.queryByRole("link")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "torrents:addRoute.noActiveInstance.addInstance" }))
    expect(screen.getByRole("button", { name: "instance form" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "instance form" }))
    expect(screen.queryByRole("button", { name: "instance form" })).toBeNull()
  })
})
