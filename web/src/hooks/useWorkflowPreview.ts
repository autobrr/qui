/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { downloadBlob, toCsv, type CsvColumn } from "@/lib/csv-export"
import { previewRowCount } from "@/lib/delete-wait"
import { formatBytes } from "@/lib/utils"
import { EDITING, workflowSaveFlowReducer, type PreviewRequest, type PreviewTarget } from "@/lib/workflow-save-flow"
import { previewScopedRule } from "@/lib/workflow-scope"
import type { AutomationInput, AutomationPreviewTorrent, PreviewView } from "@/types"

const confirmationMessages = {
  editor: {
    open: "preferences.workflowDialog.toast.previewFailed",
    more: "preferences.workflowDialog.toast.loadMoreFailed",
    switch: "preferences.workflowDialog.toast.switchViewFailed",
    success: "preferences.workflowDialog.toast.exportedTorrents",
    failure: "preferences.workflowDialog.toast.exportFailed",
  },
  overview: {
    open: "preferences.workflowsOverview.toast.previewFailed",
    more: "preferences.workflowsOverview.toast.loadMoreFailed",
    switch: "preferences.workflowsOverview.toast.switchViewFailed",
    success: "preferences.workflowsOverview.toast.exportedTorrents",
    failure: "preferences.workflowsOverview.toast.exportFailed",
  },
} as const

function fetchPage({ scope, instanceId, rule, view }: PreviewRequest, offset: number, limit: number, signal?: AbortSignal) {
  return previewScopedRule(scope, instanceId, { ...rule, enabled: true, previewView: view, previewOffset: offset, previewLimit: limit }, signal)
}

export function useWorkflowPreview<T extends AutomationInput>(source: "editor" | "overview") {
  const { t } = useTranslation("instances")
  const messages = confirmationMessages[source]
  const [state, dispatch] = useReducer(workflowSaveFlowReducer<T>, EDITING)
  const [exporting, setExporting] = useState(false)
  const pending = useRef<{ controller: AbortController; view: PreviewView } | null>(null)
  const target = "target" in state ? state.target : null
  const result = "result" in state ? state.result : null

  useEffect(() => {
    return () => pending.current?.controller.abort()
  }, [])

  const close = useCallback(() => {
    pending.current?.controller.abort()
    dispatch({ type: "closed" })
  }, [])

  async function load(type: "open" | "switch" | "more", input: PreviewRequest<T>, offset = 0) {
    const request = { ...input, offset }
    pending.current?.controller.abort()
    const controller = new AbortController()
    pending.current = { controller, view: request.view }
    dispatch({ type, request })
    try {
      const page = await fetchPage(request, request.offset, 25, controller.signal)
      dispatch({ type: "loaded", request, result: page })
    } catch (error) {
      if (controller.signal.aborted) return
      const message = error instanceof Error && error.message || t(messages[type])
      if (type === "more") toast.error(message)
      dispatch({ type: "failed", request, error: message })
    } finally {
      if (pending.current?.controller === controller) pending.current = null
    }
  }

  function changeInstance(instanceId: number) {
    if (!target || target.instanceId === instanceId) return
    const requested = state.step === "switching" ? state.request : target
    void load("open", { ...requested, instanceId })
  }

  function changeView(view: PreviewView) {
    if (!target || target.view === view || pending.current?.view === view) return
    void load("switch", { ...target, view })
  }

  function loadMore() {
    if (state.step !== "ready") return
    void load("more", state.target, state.result.examples.length)
  }

  async function exportCsv() {
    if (!result || !target || exporting || state.step === "switching") return
    const total = previewRowCount(result)
    const toastId = toast.loading(t("preferences.workflowsOverview.toast.exportProgress", { done: 0, total }))
    setExporting(true)
    try {
      const items: AutomationPreviewTorrent[] = []
      while (items.length < total) {
        const page = await fetchPage(target, items.length, 500)
        if (!page.examples.length) break
        items.push(...page.examples)
        toast.loading(t("preferences.workflowsOverview.toast.exportProgress", { done: items.length, total }), { id: toastId })
      }
      const columns: CsvColumn<AutomationPreviewTorrent>[] = [
        { header: t("preferences.workflowDialog.csv.name"), accessor: item => item.name },
        { header: t("preferences.workflowDialog.csv.hash"), accessor: item => item.hash },
        { header: t("preferences.workflowDialog.csv.tracker"), accessor: item => item.tracker },
        { header: t("preferences.workflowDialog.csv.size"), accessor: item => formatBytes(item.size) },
        { header: t("preferences.workflowDialog.csv.ratio"), accessor: item => item.ratio === -1 ? t("preferences.workflowDialog.infinity") : item.ratio.toFixed(2) },
        { header: t("preferences.workflowDialog.csv.seedingTimeSeconds"), accessor: item => item.seedingTime },
        { header: t("preferences.workflowDialog.csv.category"), accessor: item => item.category },
        { header: t("preferences.workflowDialog.csv.tags"), accessor: item => item.tags },
        { header: t("preferences.workflowDialog.csv.state"), accessor: item => item.state },
        { header: t("preferences.workflowDialog.csv.addedOn"), accessor: item => item.addedOn },
        { header: t("preferences.workflowDialog.csv.path"), accessor: item => item.contentPath ?? "" },
      ]
      if (source === "editor") columns.push({ header: t("preferences.workflowDialog.csv.score"), accessor: item => item.score?.toFixed(2) ?? "" })
      if (target.rule.conditions.delete?.enabled) {
        columns.push({ header: t("preferences.workflowDialog.csv.deletes"), accessor: item => item.waitsUntil ? new Date(item.waitsUntil * 1000).toISOString() : t("preferences.workflowDialog.csv.deletesNow") })
      }
      const name = (target.rule.name || t("preferences.workflowDialog.automationFallbackName")).replace(/[^a-zA-Z0-9-_]/g, "_")
      downloadBlob(toCsv(items, columns), `${name}_preview.csv`)
      toast.success(t(messages.success, { count: items.length }), { id: toastId })
    } catch (error) {
      toast.error(error instanceof Error && error.message || t(messages.failure), { id: toastId })
    } finally {
      setExporting(false)
    }
  }

  return {
    open: (input: PreviewTarget<T>) => void load("open", { ...input, view: "needed" }),
    close,
    askDryRun: () => dispatch({ type: "dryRunAsked" }),
    askingDryRun: state.step === "askingDryRun",
    target,
    changeInstance,
    preview: {
      result,
      view: target?.view ?? "needed",
      loading: state.step === "loading",
      error: state.step === "failed" ? state.error : null,
      switching: state.step === "switching",
      switchError: "switchError" in state ? state.switchError : undefined,
      paging: state.step === "paging",
      exporting,
      changeView,
      loadMore,
      exportCsv,
    },
  }
}
