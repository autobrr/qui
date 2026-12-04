/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { Automation } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [{ id: 1, isActive: true }, { id: 2, isActive: false }],
  listAutomations: vi.fn(),
  listGlobalAutomations: vi.fn(),
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances }) }))
vi.mock("@/lib/api", () => ({ api: { listAutomations: mocks.listAutomations, listGlobalAutomations: mocks.listGlobalAutomations } }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, options?: { count?: number }) => `${key}:${options?.count}` }),
}))

import { WorkflowsNavStatus } from "./WorkflowsNavStatus"

function rule(id: number, enabled: boolean): Automation {
  return { id, instanceId: 1, name: `Rule ${id}`, trackerPattern: "*", enabled, dryRun: false, notify: false, sortOrder: id, conditions: { schemaVersion: "1" } }
}

function renderStatus(seed: (client: QueryClient) => void) {
  const client = new QueryClient()
  seed(client)
  render(<QueryClientProvider client={client}><WorkflowsNavStatus /></QueryClientProvider>)
}

describe("WorkflowsNavStatus", () => {
  it("counts the enabled workflows of active instances and the global ones from the cache, with no request", () => {
    renderStatus((client) => {
      client.setQueryData(["automations", 1], [rule(1, true), rule(2, false)])
      client.setQueryData(["automations", 2], [rule(3, true)])
      client.setQueryData(["automations", "global"], [rule(4, true)])
    })

    expect(screen.getByText("tabs.activeWorkflows:2")).not.toBeNull()
    expect(mocks.listAutomations).not.toHaveBeenCalled()
    expect(mocks.listGlobalAutomations).not.toHaveBeenCalled()
  })

  it("loads the workflows of the active instances and the global ones on a page that has none yet", async () => {
    mocks.listAutomations.mockResolvedValue([rule(1, true), rule(2, false)])
    mocks.listGlobalAutomations.mockResolvedValue([rule(4, true)])
    renderStatus(() => {})

    expect(await screen.findByText("tabs.activeWorkflows:2")).not.toBeNull()
    expect(mocks.listAutomations.mock.calls).toEqual([[1]])
  })

  it("shows nothing while the workflows load", () => {
    mocks.listAutomations.mockReturnValue(new Promise(() => {}))
    mocks.listGlobalAutomations.mockReturnValue(new Promise(() => {}))
    renderStatus(() => {})

    expect(screen.queryByText(/tabs\.activeWorkflows/)).toBeNull()
  })
})
