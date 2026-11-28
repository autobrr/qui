/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRuleTagActions } from "@/lib/workflow-utils"
import type { Automation } from "@/types"

type PreviewAction = "delete" | "category" | "tag" | "deleteAndCategory"

export function previewActionOf(rule: Pick<Automation, "conditions">): PreviewAction | null {
  const hasDelete = Boolean(rule.conditions.delete?.enabled)
  const hasCategory = Boolean(rule.conditions.category?.enabled)
  if (hasDelete && hasCategory) return "deleteAndCategory"
  if (hasCategory) return "category"
  if (hasDelete) return "delete"
  if (getRuleTagActions(rule).some(tag => tag.enabled)) return "tag"
  return null
}
