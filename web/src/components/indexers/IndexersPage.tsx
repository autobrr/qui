/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { ChevronDown, Globe, Link2, Plus, RefreshCw, ScanSearch, Server, TestTube, Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { AutodiscoveryDialog } from "@/components/indexers/AutodiscoveryDialog"
import { IndexerActivityPanel } from "@/components/indexers/IndexerActivityPanel"
import { IndexerDialog, type IndexerSaveRequest } from "@/components/indexers/IndexerDialog"
import { INDEXERS_KEY } from "@/components/indexers/indexer-queries"
import { IndexerToolbar } from "@/components/indexers/IndexerToolbar"
import { activeFilterCount, clearFilters, countIndexers, DEFAULT_SORT, useIndexerFilters, viewIndexers } from "@/components/indexers/indexer-view"
import { SearchHistoryPanel } from "@/components/indexers/SearchHistoryPanel"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { ResourceList, type ResourceRow } from "@/components/kit/ResourceList"
import { Section } from "@/components/kit/Section"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { useRowToggle } from "@/components/kit/use-row-toggle"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { TruncatedText } from "@/components/ui/truncated-text"
import { api } from "@/lib/api"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { patchCache } from "@/lib/optimistic"
import { formatCount } from "@/lib/utils"
import type { TorznabIndexer } from "@/types"

const TOGGLE_KEY = ["torznab-indexers", "toggle"]
const TEST_KEY = ["torznab-indexers", "test"]
const SYNC_KEY = ["torznab-indexers", "sync"]

const errorMessage = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

export function IndexersPage() {
  const indexersQuery = useQuery({
    queryKey: INDEXERS_KEY,
    queryFn: () => api.listTorznabIndexers(),
  })
  const hasIndexers = (indexersQuery.data?.length ?? 0) > 0

  return (
    <>
      <IndexersSection query={indexersQuery} />
      {hasIndexers && <IndexerActivityPanel />}
      {hasIndexers && <SearchHistoryPanel />}
    </>
  )
}

function IndexersSection({ query }: { query: UseQueryResult<TorznabIndexer[]> }) {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const indexers = query.data ?? []
  const filters = useIndexerFilters()
  const [sort, setSort] = useState(DEFAULT_SORT)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<TorznabIndexer | null>(null)
  const [editorSession, setEditorSession] = useState(0)
  const [discoverOpen, setDiscoverOpen] = useState(false)
  const [deleteAllOpen, setDeleteAllOpen] = useState(false)

  const shown = viewIndexers(indexers, filters, sort)
  const filtered = activeFilterCount(filters) > 0
  const invalidate = () => queryClient.invalidateQueries({ queryKey: INDEXERS_KEY })
  const patchInCache = (id: number, patch: (indexer: TorznabIndexer) => TorznabIndexer) =>
    queryClient.setQueryData<TorznabIndexer[]>(INDEXERS_KEY, (old) => old?.map((indexer) => indexer.id === id ? patch(indexer) : indexer))

  const saveMutation = useMutation({
    mutationFn: ({ id, data }: IndexerSaveRequest) => id === null ? api.createTorznabIndexer(data) : api.updateTorznabIndexer(id, data),
    onSuccess: ({ warnings, ...saved }, { id }) => {
      queryClient.setQueryData<TorznabIndexer[]>(INDEXERS_KEY, (old) => old && (id === null
        ? [...old.filter((indexer) => indexer.id !== saved.id), saved]
        : old.map((indexer) => indexer.id === saved.id ? saved : indexer)))
      if (warnings?.length) {
        toast.warning(t(id === null ? "indexers.dialog.toast.createdWithWarnings" : "indexers.dialog.toast.updatedWithWarnings", { warnings: warnings.join(", ") }))
      } else {
        toast.success(t(id === null ? "indexers.dialog.toast.createdSuccess" : "indexers.dialog.toast.updatedSuccess"))
      }
      void invalidate()
      setEditorOpen(false)
    },
  })

  const toggle = useRowToggle({
    listKey: INDEXERS_KEY,
    mutationKey: TOGGLE_KEY,
    checked: (indexer: TorznabIndexer) => indexer.enabled,
    patch: (indexer, enabled) => ({ ...indexer, enabled }),
    mutationFn: (indexer, enabled) => api.updateTorznabIndexer(indexer.id, { enabled }),
    failedText: t("indexers.dialog.toast.failedEdit"),
    onSuccess: ({ warnings }) => {
      if (warnings?.length) toast.warning(t("indexers.dialog.toast.updatedWithWarnings", { warnings: warnings.join(", ") }))
    },
  })

  const setTestResult = (id: number, status: "ok" | "error", error?: string) =>
    patchInCache(id, (indexer) => ({ ...indexer, last_test_status: status, last_test_error: error, last_test_at: new Date().toISOString() }))

  const testMutation = useMutation({
    mutationKey: TEST_KEY,
    mutationFn: (id: number) => api.testTorznabIndexer(id),
    onSuccess: (_result, id) => setTestResult(id, "ok"),
    onError: (error, id) => setTestResult(id, "error", errorMessage(error, t("indexers.toast.testFailed"))),
  })
  const testing = usePendingIds(TEST_KEY)

  const test = (indexer: TorznabIndexer) =>
    testMutation.mutateAsync(indexer.id).then(
      () => toast.success(t("indexers.toast.testSuccess")),
      (error: unknown) => toast.error(errorMessage(error, t("indexers.toast.testFailed")))
    )

  const testAll = async () => {
    if (shown.length === 0) {
      toast.info(t("indexers.toast.noIndexersToTest"))
      return
    }
    const toastId = toast.loading(t("indexers.toast.testing", { count: shown.length, total: formatCount(shown.length) }))
    let done = 0
    const settle = (name: string, ok: boolean) => {
      done++
      toast.loading(t("indexers.toast.testingProgress", { done: formatCount(done), count: shown.length }), { id: toastId })
      return { name, ok }
    }
    const results = await Promise.all(shown.map((indexer) =>
      testMutation.mutateAsync(indexer.id).then(() => settle(indexer.name, true), () => settle(indexer.name, false))
    ))
    const failed = results.filter((result) => !result.ok).map((result) => result.name)
    if (failed.length === 0) {
      toast.success(t("indexers.toast.testAllSuccess", { count: results.length, total: formatCount(results.length) }), { id: toastId })
    } else {
      toast.warning(t("indexers.toast.testAllPartial", { success: formatCount(results.length - failed.length), failed: formatCount(failed.length) }), { id: toastId })
      toast.error(t("indexers.toast.failedIndexers", { names: failed.join(", ") }))
    }
  }

  const syncMutation = useMutation({
    mutationKey: SYNC_KEY,
    mutationFn: (id: number) => api.syncTorznabCaps(id),
    onSuccess: ({ id, capabilities, categories }) => {
      patchInCache(id, (indexer) => ({ ...indexer, capabilities, categories }))
      toast.success(t("indexers.toast.capsSynced"))
    },
    onError: (error) => toast.error(errorMessage(error, t("indexers.toast.failedToSyncCaps"))),
  })
  const syncing = usePendingIds(SYNC_KEY)

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteTorznabIndexer(id),
    onMutate: (id) => patchCache<TorznabIndexer[]>(queryClient, INDEXERS_KEY, (old) => old.filter((indexer) => indexer.id !== id)),
    onError: (error, _id, rollback) => {
      rollback?.()
      toast.error(errorMessage(error, t("indexers.toast.deleteFailed")))
    },
    onSettled: invalidate,
  })

  const deleteAll = async () => {
    const all = indexers
    const results = await Promise.all(all.map((indexer) => api.deleteTorznabIndexer(indexer.id).then(() => true, () => false)))
    const failed = all.filter((_indexer, index) => !results[index]).map((indexer) => indexer.name)
    const deleted = new Set(all.filter((_indexer, index) => results[index]).map((indexer) => indexer.id))
    await queryClient.cancelQueries({ queryKey: INDEXERS_KEY })
    queryClient.setQueryData<TorznabIndexer[]>(INDEXERS_KEY, (old) => old?.filter((indexer) => !deleted.has(indexer.id)))
    if (failed.length === 0) {
      toast.success(t("indexers.toast.deleteAllSuccess", { count: all.length, total: formatCount(all.length) }))
    } else {
      toast.warning(t("indexers.toast.deleteAllPartial", { count: all.length - failed.length, success: formatCount(all.length - failed.length), failed: formatCount(failed.length), names: failed.join(", ") }))
    }
    await invalidate()
  }

  const openEditor = (indexer: TorznabIndexer | null) => {
    saveMutation.reset()
    setEditing(indexer)
    setEditorSession((session) => session + 1)
    setEditorOpen(true)
  }

  const status = (indexer: TorznabIndexer): ResourceRow["status"] => {
    if (testing.has(indexer.id)) return { tone: "off", label: t("indexers.list.testing") }
    const tested = (label: string) => indexer.last_test_at ? t("indexers.list.testedAgo", { status: label, age: formatRelativeTime(indexer.last_test_at) }) : label
    if (indexer.last_test_status === "ok") return { tone: "ok", label: tested(t("indexers.table.working")) }
    if (indexer.last_test_status === "error") return { tone: "error", label: tested(t("indexers.table.failed")) }
    return { tone: "off", label: t("indexers.table.untested") }
  }

  const summary = filtered
    ? t("indexers.table.showingCount", { count: indexers.length, shown: formatCount(shown.length), total: formatCount(indexers.length) })
    : t("indexers.page.summary", {
      enabled: formatCount(indexers.filter((indexer) => indexer.enabled).length),
      capabilities: formatCount(indexers.filter((indexer) => indexer.capabilities?.length).length),
    })

  return (
    <>
      <Section
        title={t("indexers.title")}
        description={t("indexers.page.description")}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={!query.data}>
                <Plus />
                {t("indexers.dialog.addTitle")}
                <ChevronDown className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem className="pointer-coarse:py-2.5" onSelect={() => setDiscoverOpen(true)}>
                <ScanSearch />
                {t("indexers.page.addMenu.discover")}
              </DropdownMenuItem>
              <DropdownMenuItem className="pointer-coarse:py-2.5" onSelect={() => openEditor(null)}>
                <Link2 />
                {t("indexers.page.addMenu.manual")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        queries={[query]}
      >
        {indexers.length > 0 && (
          <IndexerToolbar
            summary={summary}
            filters={filters}
            counts={countIndexers(indexers, filters)}
            sort={sort}
            onSortChange={setSort}
            testLabel={filtered ? t("indexers.table.testShown", { count: shown.length }) : t("indexers.table.testAllCount", { count: indexers.length })}
            onTestAll={() => void testAll()}
            testing={testing.size > 0}
            onDeleteAll={() => setDeleteAllOpen(true)}
          />
        )}
        <ResourceList
          label={t("indexers.title")}
          items={shown}
          itemKey={(indexer) => indexer.id}
          row={(indexer) => ({
            title: indexer.name,
            icon: indexer.backend === "native" ? Globe : Server,
            status: status(indexer),
            meta: [
              t(`indexers.dialog.backends.${indexer.backend}`),
              t("indexers.list.priority", { priority: indexer.priority }),
              indexer.capabilities?.length
                ? t("indexers.list.capabilities", { count: indexer.capabilities.length })
                : t("indexers.table.noCapabilities"),
            ],
            enabled: toggle.enabled(indexer),
            onOpen: () => openEditor(indexer),
            actions: [
              { label: t("indexers.table.tooltipTest"), icon: TestTube, pending: testing.has(indexer.id), onSelect: () => void test(indexer) },
              { label: t("indexers.table.tooltipSyncCaps"), icon: RefreshCw, pending: syncing.has(indexer.id), onSelect: () => syncMutation.mutate(indexer.id) },
              {
                label: t("indexers.table.tooltipDelete"),
                icon: Trash2,
                destructive: true,
                onSelect: () => deleteMutation.mutate(indexer.id),
                confirm: {
                  title: t("indexers.deleteIndexer"),
                  description: t("indexers.deleteIndexerDescription", { name: indexer.name }),
                  confirmLabel: t("indexers.table.tooltipDelete"),
                },
              },
            ],
            detail: indexer.last_test_status === "error" && indexer.last_test_error && !testing.has(indexer.id)
              ? <TruncatedText wrap className="line-clamp-2 text-xs text-destructive [overflow-wrap:anywhere]">{indexer.last_test_error}</TruncatedText>
              : undefined,
          })}
          empty={filtered
            ? { title: t("indexers.table.noMatch") }
            : { title: t("indexers.list.emptyTitle"), description: t("indexers.list.emptyDescription"), onAdd: () => setDiscoverOpen(true) }}
        />
        {filtered && shown.length === 0 && (
          <Button variant="outline" size="sm" disabled={!filters.status.settled} onClick={() => clearFilters(filters)}>
            {t("indexers.table.clearFilters")}
          </Button>
        )}
      </Section>
      <IndexerDialog
        key={editorSession}
        open={editorOpen}
        onOpenChange={setEditorOpen}
        indexer={editing}
        pending={saveMutation.isPending}
        error={saveMutation.error
          ? errorMessage(saveMutation.error, t(editing ? "indexers.dialog.toast.failedEdit" : "indexers.dialog.toast.failedCreate"))
          : undefined}
        onSave={(request) => saveMutation.mutate(request)}
      />
      <AutodiscoveryDialog
        open={discoverOpen}
        indexers={indexers}
        onClose={() => {
          setDiscoverOpen(false)
          void invalidate()
        }}
      />
      <ConfirmDialog
        open={deleteAllOpen}
        onOpenChange={setDeleteAllOpen}
        title={t("indexers.deleteAllIndexers")}
        description={t("indexers.deleteAllDescription", { count: indexers.length, total: formatCount(indexers.length) })}
        confirmLabel={t("indexers.deleteAllIndexers")}
        onConfirm={deleteAll}
      />
    </>
  )
}
