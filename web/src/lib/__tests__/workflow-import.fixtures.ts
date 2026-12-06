/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export function source(label: string, value: unknown, id = label) {
  return { id, label, text: JSON.stringify(value) }
}

export function workflow(name: string, extra: Record<string, unknown> = {}) {
  return { name, trackerPattern: "*", conditions: { schemaVersion: "1" }, ...extra }
}

export function ruleFile(parts: Record<string, unknown[]>, extra: Record<string, unknown> = {}) {
  return { quiWorkflows: 1, ...extra, instances: Object.entries(parts).map(([name, workflows]) => ({ name, workflows })) }
}
