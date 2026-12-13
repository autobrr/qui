/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import { api } from "@/lib/api"
import type { InstanceResponse, InstanceSelection } from "@/types"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

export function useSelectionSummary() {
  const { t, i18n } = useTranslation("instances")
  const list = useMemo(() => new Intl.ListFormat(i18n.language), [i18n.language])
  return (selection?: InstanceSelection) => {
    if (!selection || selection.mode === "all") return t("preferences.workflowDialog.global.all")
    if (!selection.instances.length) return selection.mode === "only"
      ? t("preferences.workflowDialog.global.none")
      : t("preferences.workflowDialog.global.exceptNone")
    const names = list.format(selection.instances.map(ref => ref.missing
      ? t("preferences.workflowDialog.global.missing", { name: ref.name ?? ref.key })
      : ref.name ?? ref.key))
    return selection.mode === "only"
      ? t("preferences.workflowDialog.global.onlyNames", { names })
      : t("preferences.workflowDialog.global.exceptNames", { names })
  }
}

export function useGlobalInstanceSelection(open: boolean, isGlobal: boolean, instances: InstanceResponse[] | undefined, selection?: InstanceSelection) {
  const selectionEnabled = useExperimentalFeature("globalRuleInstances") && isGlobal
  const choices = useQuery({
    queryKey: ["automations", "global", "instances", instances?.map(({ id, name, isActive }) => [id, name, isActive])],
    queryFn: () => api.listGlobalInstances(),
    enabled: open && selectionEnabled,
    staleTime: 30000,
  })
  const includedInstances = useMemo(() => {
    const all = instances ?? []
    if (!selectionEnabled || !selection || selection.mode === "all") return all
    const keys = new Set(selection.instances.map(ref => ref.key))
    const included = new Set(choices.data?.filter(choice => keys.has(choice.key) === (selection.mode === "only")).map(choice => choice.instanceId))
    return all.filter(instance => included.has(instance.id))
  }, [instances, selection, choices.data, selectionEnabled])
  const previewInstances = useMemo(() => includedInstances.filter(instance => instance.isActive), [includedInstances])
  const emptySelection = selection && selection.mode !== "all" && !includedInstances.length
  return { selectionEnabled, choices, previewInstances, emptySelection }
}
