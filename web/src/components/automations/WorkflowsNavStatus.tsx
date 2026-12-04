/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { useInstances } from "@/hooks/useInstances"
import { globalRulesQueryOptions, instanceRulesQueryOptions } from "@/lib/workflow-scope"
import type { AutomationRule } from "@/types"
import { useQueries, useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"

function countEnabled(rules: readonly AutomationRule[] | undefined): number {
  return rules?.filter(rule => rule.enabled).length ?? 0
}

export function WorkflowsNavStatus() {
  const { t } = useTranslation("automations")
  const { instances } = useInstances()
  const active = (instances ?? []).filter(instance => instance.isActive)
  const instanceRules = useQueries({ queries: active.map(instance => instanceRulesQueryOptions(instance.id)) })
  const globalRules = useQuery(globalRulesQueryOptions())
  const count = instanceRules.reduce((sum, query) => sum + countEnabled(query.data), countEnabled(globalRules.data))

  if (count === 0) return null
  return <Badge variant="outline" size="sm">{t("tabs.activeWorkflows", { count })}</Badge>
}
