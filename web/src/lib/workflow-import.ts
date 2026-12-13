/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { mapWorkflowInstances, type InstanceMatches, type InstanceProblem } from "@/lib/workflow-instance-import"
import { isRuleFile, readRuleFile, type RuleFileEntry, type RulePart } from "@/lib/workflow-rule-file"
import type { ActionConditions, AutomationInput } from "@/types"
import { z } from "zod"

export interface ImportSource {
  id: string
  label: string
  text: string
  readError?: string
}

export type ImportTarget = number | "global"

export type PartTarget = ImportTarget | "skip"

export interface ImportTargets {
  plain: ImportTarget | null
  parts: Readonly<Record<string, PartTarget>>
  matches?: InstanceMatches
  takenNames: ReadonlyMap<ImportTarget, readonly string[]>
}

export interface RuleFilePart {
  key: string
  source: string
  part: RulePart
  count: number
  validWorkflows: ImportPayload[]
}

export interface ImportInputs {
  needsPlainTarget: boolean
  plainWorkflows: ImportPayload[]
  hasRuleFile: boolean
  parts: RuleFilePart[]
}

export const EMPTY_IMPORT_INPUTS: ImportInputs = {
  needsPlainTarget: false,
  plainWorkflows: [],
  hasRuleFile: false,
  parts: [],
}

export interface ImportSelectionSummary {
  workflowCount: number
  singleTarget: ImportTarget | null
  globalWorkflows: ImportPayload[]
}

export type ImportProblem = InstanceProblem | "unreadable" | "invalidJson" | "wrongShape" | "emptyList" | "notObject" | "missingName" | "missingConditions" | "newerVersion" | "notPart" | "globalNotList"

export type SkipReason = { kind: "workflow"; name: string } | { kind: "unknownKey"; key: string } | { kind: "part"; part: RulePart; count: number }

export type TurnedOffAction = "exportToInstance" | "transferToInstance" | "externalProgram"

export type ImportNote =
  | { kind: "droppedKey"; key: string }
  | { kind: "actionOff"; action: TurnedOffAction }

export type ImportPayload = AutomationInput & Record<string, unknown>

export type ImportStep =
  | { kind: "create"; source: string; name: string; target: ImportTarget; payload: ImportPayload; notes: ImportNote[] }
  | { kind: "failed"; source: string; name: string | null; item: number | null; problem: ImportProblem; detail?: string }
  | { kind: "skipped"; source: string; reason: SkipReason }

export type ImportLine =
  | { status: "imported"; source: string; target: ImportTarget; name: string; newName: string | null; notes: ImportNote[] }
  | { status: "failed"; source: string; target: ImportTarget | null; name: string | null; item: number | null; problem: ImportProblem | "server"; detail?: string }
  | { status: "skipped"; source: string; reason: SkipReason }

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

type ReadSource =
  | { kind: "failed"; problem: ImportProblem; detail?: string }
  | { kind: "workflows"; items: unknown[]; listed: boolean }
  | { kind: "ruleFile"; entries: RuleFileEntry[] }

function readSource(source: ImportSource): ReadSource {
  if (source.readError !== undefined) return { kind: "failed", problem: "unreadable", detail: source.readError }
  let parsed: unknown
  try {
    parsed = JSON.parse(source.text)
  } catch (error) {
    return { kind: "failed", problem: "invalidJson", detail: error instanceof Error ? error.message : String(error) }
  }
  if (Array.isArray(parsed)) {
    return parsed.length === 0 ? { kind: "failed", problem: "emptyList" } : { kind: "workflows", items: parsed, listed: true }
  }
  const object = jsonObject.safeParse(parsed)
  if (!object.success) return { kind: "failed", problem: "wrongShape" }
  if (!isRuleFile(object.data)) return { kind: "workflows", items: [object.data], listed: false }
  const file = readRuleFile(object.data)
  return file.ok ? { kind: "ruleFile", entries: file.entries } : { kind: "failed", problem: "newerVersion" }
}

function partKey(source: string, part: RulePart): string {
  return JSON.stringify(part.kind === "global" ? [source, "global"] : [source, part.index, part.name])
}

function prepareWorkflow(workflow: ImportPayload): { payload: ImportPayload; notes: ImportNote[] } {
  const payload: ImportPayload = { ...workflow }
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
  return { payload, notes }
}

function validWorkflowsOf(items: unknown[]): ImportPayload[] {
  const payloads: ImportPayload[] = []
  for (const item of items) {
    const workflow = readWorkflow(item)
    if (workflow.ok) payloads.push(workflow.workflow)
  }
  return payloads
}

export function readImportInputs(sources: ImportSource[]): ImportInputs {
  const inputs: ImportInputs = { needsPlainTarget: false, plainWorkflows: [], hasRuleFile: false, parts: [] }
  for (const source of sources) {
    const read = readSource(source)
    if (read.kind === "workflows") {
      inputs.plainWorkflows.push(...validWorkflowsOf(read.items))
      continue
    }
    if (read.kind !== "ruleFile") continue
    inputs.hasRuleFile = true
    for (const entry of read.entries) {
      if (entry.kind !== "part") continue
      inputs.parts.push({
        key: partKey(source.id, entry.part),
        source: source.label,
        part: entry.part,
        count: entry.items.length,
        validWorkflows: validWorkflowsOf(entry.items),
      })
    }
  }
  inputs.needsPlainTarget = inputs.plainWorkflows.length > 0
  return inputs
}

export function mergeImportInputs(left: ImportInputs, right: ImportInputs): ImportInputs {
  if (left === EMPTY_IMPORT_INPUTS) return right
  if (right === EMPTY_IMPORT_INPUTS) return left
  const plainWorkflows = [...left.plainWorkflows, ...right.plainWorkflows]
  return {
    needsPlainTarget: plainWorkflows.length > 0,
    plainWorkflows,
    hasRuleFile: left.hasRuleFile || right.hasRuleFile,
    parts: [...left.parts, ...right.parts],
  }
}

export function summarizeImportSelection(
  inputs: ImportInputs,
  plainTarget: ImportTarget | null,
  partTargets: Readonly<Record<string, PartTarget>>
): ImportSelectionSummary {
  let workflowCount = 0
  const targets = new Set<ImportTarget>()
  const globalWorkflows: ImportPayload[] = []

  if (inputs.plainWorkflows.length > 0 && plainTarget !== null) {
    workflowCount += inputs.plainWorkflows.length
    targets.add(plainTarget)
    if (plainTarget === "global") {
      for (const workflow of inputs.plainWorkflows) globalWorkflows.push(prepareWorkflow(workflow).payload)
    }
  }

  for (const part of inputs.parts) {
    const target = partTargets[part.key] ?? "skip"
    if (target === "skip" || part.validWorkflows.length === 0) continue
    workflowCount += part.validWorkflows.length
    targets.add(target)
    if (target === "global") {
      for (const workflow of part.validWorkflows) globalWorkflows.push(prepareWorkflow(workflow).payload)
    }
  }

  return {
    workflowCount,
    singleTarget: targets.size === 1 ? [...targets][0] : null,
    globalWorkflows,
  }
}

export function defaultPartTarget(part: RulePart, instances: { id: number; name: string }[]): PartTarget {
  if (part.kind === "global") return "global"
  const matches = instances.filter(instance => instance.name.toLowerCase() === part.name.toLowerCase())
  return matches.length === 1 ? matches[0].id : "skip"
}

function planFailedItems(source: string, items: unknown[], listed: boolean): ImportStep[] {
  const steps: ImportStep[] = []
  items.forEach((value, index) => {
    const workflow = readWorkflow(value)
    if (!workflow.ok) steps.push({ kind: "failed", source, name: workflow.name, item: listed ? index + 1 : null, problem: workflow.problem })
  })
  return steps
}

function planItems(source: string, items: unknown[], listed: boolean, target: ImportTarget, taken: Set<string>, matches?: InstanceMatches): ImportStep[] {
  return items.map((value, index): ImportStep => {
    const item = listed ? index + 1 : null
    const workflow = readWorkflow(value)
    if (!workflow.ok) return { kind: "failed", source, name: workflow.name, item, problem: workflow.problem }

    const mapped = mapWorkflowInstances(workflow.workflow, target === "global", matches)
    if (mapped.problem === "skipped") return { kind: "skipped", source, reason: { kind: "workflow", name: workflow.workflow.name } }
    if (mapped.problem) return { kind: "failed", source, name: workflow.workflow.name, item, problem: mapped.problem }
    const { payload, notes } = prepareWorkflow(mapped.data)
    payload.name = importedName(workflow.workflow.name, taken)
    taken.add(payload.name.toLowerCase())

    return { kind: "create", source, name: workflow.workflow.name, target, payload, notes }
  })
}

export function planWorkflowImport(sources: ImportSource[], targets: ImportTargets): ImportStep[] {
  const taken = new Map<ImportTarget, Set<string>>()
  const takenOn = (target: ImportTarget) => {
    let names = taken.get(target)
    if (!names) {
      names = new Set((targets.takenNames.get(target) ?? []).map(name => name.toLowerCase()))
      taken.set(target, names)
    }
    return names
  }
  const steps: ImportStep[] = []

  for (const source of sources) {
    const read = readSource(source)
    if (read.kind === "failed") {
      steps.push({ kind: "failed", source: source.label, name: null, item: null, problem: read.problem, detail: read.detail })
    } else if (read.kind === "workflows") {
      if (targets.plain !== null) steps.push(...planItems(source.label, read.items, read.listed, targets.plain, takenOn(targets.plain), targets.matches))
      else steps.push(...planFailedItems(source.label, read.items, read.listed))
    } else {
      for (const entry of read.entries) {
        if (entry.kind === "unknownKey") {
          steps.push({ kind: "skipped", source: source.label, reason: { kind: "unknownKey", key: entry.key } })
          continue
        }
        if (entry.kind === "globalNotList") {
          steps.push({ kind: "failed", source: source.label, name: null, item: null, problem: "globalNotList" })
          continue
        }
        if (entry.kind === "notPart") {
          steps.push({ kind: "failed", source: source.label, name: null, item: entry.index === null ? null : entry.index + 1, problem: "notPart" })
          continue
        }
        const target = targets.parts[partKey(source.id, entry.part)] ?? "skip"
        if (target === "skip") {
          steps.push({ kind: "skipped", source: source.label, reason: { kind: "part", part: entry.part, count: entry.items.length } })
          continue
        }
        steps.push(...planItems(source.label, entry.items, true, target, takenOn(target), targets.matches))
      }
    }
  }

  return steps
}

export async function sendWorkflowImport(
  steps: ImportStep[],
  create: (target: ImportTarget, payload: ImportPayload) => Promise<unknown>,
  onProgress: (done: number, total: number) => void = () => {}
): Promise<ImportLine[]> {
  const lines: ImportLine[] = []
  const total = steps.filter(step => step.kind === "create").length
  let done = 0
  onProgress(done, total)
  for (const step of steps) {
    if (step.kind === "failed") {
      lines.push({ status: "failed", source: step.source, target: null, name: step.name, item: step.item, problem: step.problem, detail: step.detail })
      continue
    }
    if (step.kind === "skipped") {
      lines.push({ status: "skipped", source: step.source, reason: step.reason })
      continue
    }
    try {
      await create(step.target, step.payload).finally(() => onProgress(++done, total))
      lines.push({ status: "imported", source: step.source, target: step.target, name: step.name, newName: step.payload.name === step.name ? null : step.payload.name, notes: step.notes })
    } catch (error) {
      lines.push({ status: "failed", source: step.source, target: step.target, name: step.name, item: null, problem: "server", detail: error instanceof Error ? error.message : String(error) })
    }
  }
  return lines
}
