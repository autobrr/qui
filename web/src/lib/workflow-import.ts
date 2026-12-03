/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ActionConditions, AutomationInput } from "@/types"
import { z } from "zod"

export interface ImportSource {
  label: string
  text: string
  readError?: string
}

export interface ImportTarget {
  instanceId: number
  takenNames: string[]
}

export type ImportProblem = "unreadable" | "invalidJson" | "wrongShape" | "emptyList" | "notObject" | "missingName" | "missingConditions"

export type TurnedOffAction = "exportToInstance" | "transferToInstance" | "externalProgram"

export type ImportNote =
  | { kind: "droppedKey"; key: string }
  | { kind: "actionOff"; action: TurnedOffAction }

export type ImportPayload = AutomationInput & Record<string, unknown>

export type ImportStep =
  | { kind: "create"; source: string; name: string; instanceId: number; payload: ImportPayload; notes: ImportNote[] }
  | { kind: "failed"; source: string; name: string | null; item: number | null; problem: ImportProblem; detail?: string }

export type ImportLine =
  | { status: "imported"; source: string; name: string; newName: string | null; notes: ImportNote[] }
  | { status: "failed"; source: string; name: string | null; item: number | null; problem: ImportProblem | "server"; detail?: string }

const jsonObject = z.record(z.string(), z.unknown())
const workflowName = z.string().refine(name => name.trim() !== "")
const workflowConditions = z.custom<ActionConditions>(value => jsonObject.safeParse(value).success)

type ReadWorkflow =
  | { ok: true; workflow: ImportPayload }
  | { ok: false; name: string | null; problem: ImportProblem }

function readWorkflow(value: unknown): ReadWorkflow {
  const object = jsonObject.safeParse(value)
  if (!object.success) return { ok: false, name: null, problem: "notObject" }
  const name = workflowName.safeParse(object.data.name)
  if (!name.success) return { ok: false, name: null, problem: "missingName" }
  const conditions = workflowConditions.safeParse(object.data.conditions)
  if (!conditions.success) return { ok: false, name: name.data, problem: "missingConditions" }
  return { ok: true, workflow: { ...object.data, name: name.data, conditions: conditions.data } }
}

function turnOffTargetActions(conditions: ActionConditions): { conditions: ActionConditions; notes: ImportNote[] } {
  const next: ActionConditions = { ...conditions }
  const notes: ImportNote[] = []
  if (conditions.exportToInstance?.enabled) {
    next.exportToInstance = { ...conditions.exportToInstance, enabled: false }
    notes.push({ kind: "actionOff", action: "exportToInstance" })
  }
  if (conditions.transferToInstance?.enabled) {
    next.transferToInstance = { ...conditions.transferToInstance, enabled: false }
    notes.push({ kind: "actionOff", action: "transferToInstance" })
  }
  if (conditions.externalProgram?.enabled) {
    next.externalProgram = { ...conditions.externalProgram, enabled: false }
    notes.push({ kind: "actionOff", action: "externalProgram" })
  }
  return { conditions: next, notes }
}

function importedName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${name} (imported)` : `${name} (imported ${n})`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

function sourceItems(source: ImportSource): { items: unknown[]; listed: boolean } | { problem: ImportProblem; name: string | null; detail?: string } {
  if (source.readError !== undefined) return { problem: "unreadable", name: null, detail: source.readError }
  let parsed: unknown
  try {
    parsed = JSON.parse(source.text)
  } catch (error) {
    return { problem: "invalidJson", name: null, detail: error instanceof Error ? error.message : String(error) }
  }
  if (Array.isArray(parsed)) {
    return parsed.length === 0 ? { problem: "emptyList", name: null } : { items: parsed, listed: true }
  }
  if (!jsonObject.safeParse(parsed).success) return { problem: "wrongShape", name: null }
  return { items: [parsed], listed: false }
}

export function planWorkflowImport(sources: ImportSource[], target: ImportTarget): ImportStep[] {
  const taken = new Set(target.takenNames.map(name => name.toLowerCase()))
  const steps: ImportStep[] = []

  for (const source of sources) {
    const read = sourceItems(source)
    if ("problem" in read) {
      steps.push({ kind: "failed", source: source.label, name: read.name, item: null, problem: read.problem, detail: read.detail })
      continue
    }

    read.items.forEach((value, index) => {
      const item = read.listed ? index + 1 : null
      const workflow = readWorkflow(value)
      if (!workflow.ok) {
        steps.push({ kind: "failed", source: source.label, name: workflow.name, item, problem: workflow.problem })
        return
      }

      const payload: ImportPayload = { ...workflow.workflow }
      const notes: ImportNote[] = []
      for (const key of Object.keys(payload)) {
        if (!key.startsWith("_")) continue
        delete payload[key]
        notes.push({ kind: "droppedKey", key })
      }
      delete payload.sortOrder
      const turnedOff = turnOffTargetActions(payload.conditions)
      payload.conditions = turnedOff.conditions
      notes.push(...turnedOff.notes)
      payload.enabled = false
      payload.name = importedName(workflow.workflow.name, taken)
      taken.add(payload.name.toLowerCase())

      steps.push({ kind: "create", source: source.label, name: workflow.workflow.name, instanceId: target.instanceId, payload, notes })
    })
  }

  return steps
}

export async function sendWorkflowImport(
  steps: ImportStep[],
  create: (instanceId: number, payload: ImportPayload) => Promise<unknown>
): Promise<ImportLine[]> {
  const lines: ImportLine[] = []
  for (const step of steps) {
    if (step.kind === "failed") {
      lines.push({ status: "failed", source: step.source, name: step.name, item: step.item, problem: step.problem, detail: step.detail })
      continue
    }
    try {
      await create(step.instanceId, step.payload)
      lines.push({ status: "imported", source: step.source, name: step.name, newName: step.payload.name === step.name ? null : step.payload.name, notes: step.notes })
    } catch (error) {
      lines.push({ status: "failed", source: step.source, name: step.name, item: null, problem: "server", detail: error instanceof Error ? error.message : String(error) })
    }
  }
  return lines
}
