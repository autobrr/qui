/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { inCardOrder, toExportFormat, type WorkflowExport } from "@/lib/workflow-utils"
import type { AutomationRule } from "@/types"
import { z } from "zod"

export const RULE_FILE_VERSION = 1

export interface RuleFile {
  quiWorkflows: typeof RULE_FILE_VERSION
  global?: WorkflowExport[]
  instances: { name: string; workflows: WorkflowExport[] }[]
}

export type RulePart = { kind: "global" } | { kind: "instance"; index: number; name: string }

export type RuleFileEntry =
  | { kind: "part"; part: RulePart; items: unknown[] }
  | { kind: "notPart"; index: number | null }
  | { kind: "globalNotList" }
  | { kind: "unknownKey"; key: string }

const rulePart = z.object({ name: z.string(), workflows: z.array(z.unknown()) })

export function buildRuleFile(global: AutomationRule[] | null, instances: { name: string; rules: AutomationRule[] }[]): RuleFile {
  return {
    quiWorkflows: RULE_FILE_VERSION,
    ...(global === null ? {} : { global: inCardOrder(global).map(toExportFormat) }),
    instances: instances.map(part => ({
      name: part.name,
      workflows: inCardOrder(part.rules).map(toExportFormat),
    })),
  }
}

export function ruleFileName(date: Date): string {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-")
  return `qui-workflows-${day}.json`
}

export function isRuleFile(value: Record<string, unknown>): boolean {
  return "quiWorkflows" in value
}

export function readRuleFile(file: Record<string, unknown>): { ok: true; entries: RuleFileEntry[] } | { ok: false } {
  if (file.quiWorkflows !== RULE_FILE_VERSION) return { ok: false }
  const entries: RuleFileEntry[] = []
  for (const [key, value] of Object.entries(file)) {
    if (key === "quiWorkflows") continue
    if (key === "global") {
      entries.push(Array.isArray(value) ? { kind: "part", part: { kind: "global" }, items: value } : { kind: "globalNotList" })
    } else if (key !== "instances") {
      entries.push({ kind: "unknownKey", key })
    } else if (!Array.isArray(value)) {
      entries.push({ kind: "notPart", index: null })
    } else {
      value.forEach((item: unknown, index) => {
        const part = rulePart.safeParse(item)
        entries.push(part.success ? { kind: "part", part: { kind: "instance", index, name: part.data.name }, items: part.data.workflows } : { kind: "notPart", index })
      })
    }
  }
  return { ok: true, entries }
}
