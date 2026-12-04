/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import type { Automation, AutomationActivity } from "@/types"

const mocks = vi.hoisted(() => ({
  updateAutomation: vi.fn(),
  deleteAutomation: vi.fn(),
  createAutomation: vi.fn(),
  deleteAutomationActivity: vi.fn(),
  listAutomations: vi.fn(() => new Promise(() => {})),
  getAutomationActivity: vi.fn(() => new Promise(() => {})),
  getPendingDeletes: vi.fn(() => new Promise(() => {})),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/api", () => ({ api: mocks }))
vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

import { instanceScope } from "@/lib/workflow-scope"
import { useWorkflowRuleMutations } from "./useWorkflowRuleMutations"

function rule(id: number, overrides: Partial<Automation> = {}): Automation {
  return {
    id, instanceId: 1, name: `Rule ${id}`, trackerPattern: "*", enabled: false, dryRun: false, notify: false, sortOrder: id,
    conditions: { schemaVersion: "1", pause: { enabled: true } },
    ...overrides,
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function setup(rules: Automation[]) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  client.setQueryData(["automations", 1], rules)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useWorkflowRuleMutations(), { wrapper })
  const cached = () => client.getQueryData<Automation[]>(["automations", 1])
  return { client, result, cached }
}

const scope = instanceScope(1)

describe("useWorkflowRuleMutations", () => {
  it("flips the switch in the list before the server answers and flips it back when the save fails", async () => {
    const answer = deferred<Automation>()
    mocks.updateAutomation.mockReturnValueOnce(answer.promise)
    const { result, cached } = setup([rule(1), rule(2)])

    act(() => result.current.toggle.mutate({ scope, rule: rule(1), id: 1 }))
    await waitFor(() => expect(cached()?.map(row => row.enabled)).toEqual([true, false]))

    await act(async () => answer.reject(new Error("boom")))
    await waitFor(() => expect(cached()?.map(row => row.enabled)).toEqual([false, false]))
    expect(mocks.toast.error).toHaveBeenCalledWith("boom")
  })

  it("removes the row at once and brings it back when the delete fails", async () => {
    const answer = deferred<void>()
    mocks.deleteAutomation.mockReturnValueOnce(answer.promise)
    const { result, cached } = setup([rule(1), rule(2)])

    act(() => result.current.remove.mutate({ scope, ruleId: 2 }))
    await waitFor(() => expect(cached()?.map(row => row.id)).toEqual([1]))

    await act(async () => answer.reject(new Error("refused")))
    await waitFor(() => expect(cached()?.map(row => row.id)).toEqual([1, 2]))
  })

  it("adds the copy as a saving row and gives it the id of the server", async () => {
    const answer = deferred<Automation>()
    mocks.createAutomation.mockReturnValueOnce(answer.promise)
    const { result, cached } = setup([rule(1, { sortOrder: 3 })])

    act(() => result.current.duplicate.mutate({ scope, source: rule(1), payload: { name: "Rule 1 (copy)", conditions: rule(1).conditions }, tempId: -1 }))
    await waitFor(() => expect(cached()?.map(row => [row.id, row.name, row.sortOrder])).toEqual([[1, "Rule 1", 3], [-1, "Rule 1 (copy)", 4]]))

    await act(async () => answer.resolve(rule(9, { name: "Rule 1 (copy)" })))
    await waitFor(() => expect(cached()?.map(row => row.id)).toEqual([1, 9]))
  })

  it("drops the old activity at once and restores it when the delete fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"))
    const answer = deferred<{ deleted: number }>()
    mocks.deleteAutomationActivity.mockReturnValueOnce(answer.promise)
    const { client, result } = setup([])
    const events: AutomationActivity[] = [
      { id: 1, instanceId: 1, hash: "", action: "paused", outcome: "success", createdAt: "2026-12-03T10:00:00Z" },
      { id: 2, instanceId: 1, hash: "", action: "paused", outcome: "success", createdAt: "2026-11-01T10:00:00Z" },
    ]
    client.setQueryData(["automation-activity", 1], events)
    const ids = () => client.getQueryData<AutomationActivity[]>(["automation-activity", 1])?.map(event => event.id)

    act(() => result.current.clearActivity.mutate({ instanceId: 1, keepDays: 7 }))
    await waitFor(() => expect(ids()).toEqual([1]))

    await act(async () => answer.reject(new Error("locked")))
    await waitFor(() => expect(ids()).toEqual([1, 2]))
  })
})
