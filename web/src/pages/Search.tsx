/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { torznabIndexersQuery } from "@/components/indexers/indexer-queries"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Page } from "@/components/layout/Page"
import { PartialStatus } from "@/components/search/PartialStatus"
import { RecentMeta, SearchForm } from "@/components/search/SearchForm"
import { Searching, SearchProgressBar } from "@/components/search/SearchProgress"
import { RefreshButton, SearchResults } from "@/components/search/SearchResults"
import { AddTorrentDialog, type AddTorrentDropPayload } from "@/components/torrents/AddTorrentDialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import { useInstances } from "@/hooks/useInstances"
import { useSearchType } from "@/hooks/useSearchPreferences"
import { api } from "@/lib/api"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { inferSearchTypeFromCategories, resolveSuggestionIndexerIds } from "@/lib/search-derived-params"
import { indexerActivityQuery, recentSearchesQuery } from "@/lib/search-queries"
import { streamTorznabSearch } from "@/lib/search-stream"
import { activeAdvancedFields, buildSearchRequest, DEFAULT_SORT, markAdded, resultKey, type AddedResults, type AdvancedParams, type ResultSort, type SubmittedSearch } from "@/lib/search-results"
import { mergeRetry, newRun, retryRun, runIndexerIds, runRequest, searchResultsKey, type SearchRun, type SearchRunResult } from "@/lib/search-run"
import { cn } from "@/lib/utils"
import type { TorznabIndexer, TorznabRecentSearch, TorznabSearchResponse, TorznabSearchResult } from "@/types"
import { keepPreviousData, skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { AlertCircle, ChevronRight, History, Search as SearchIcon, Server } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const REFRESH_COOLDOWN_MS = 30_000
const RECENT_LIMIT = 8
const RESULTS_KEPT_MS = 10 * 60 * 1000

let lastRun: SearchRun | null = null

interface Adding {
  instanceId: number
  payload: AddTorrentDropPayload | null
  keyByUrl: ReadonlyMap<string, string>
}

function buildCategoryNames(indexers: TorznabIndexer[]): Map<number, string> {
  const names = new Map<number, string>()
  for (const indexer of indexers) {
    const categories = indexer.categories ?? []
    for (const category of categories) {
      const parentId = Math.floor(category.category_id / 1000) * 1000
      const parent = category.category_id === parentId ? category : categories.find(candidate => candidate.category_id === parentId)
      if (parent && !names.has(category.category_id)) names.set(category.category_id, parent.category_name)
    }
  }
  return names
}

function restoreRun(queryClient: QueryClient): SearchRun | null {
  return lastRun && queryClient.getQueryData(searchResultsKey(lastRun)) ? lastRun : null
}

export function Search() {
  const { t } = useTranslation("search")
  const queryClient = useQueryClient()
  const streamResults = useExperimentalFeature("searchStream")
  const settled = useClientSettingsSettled()
  const { instances: instanceList } = useInstances()
  const instances = useMemo(() => instanceList ?? [], [instanceList])
  const [type, setType] = useSearchType()

  const indexersQuery = useQuery(torznabIndexersQuery)
  const indexers = useMemo(() => (indexersQuery.data ?? []).filter(indexer => indexer.enabled), [indexersQuery.data])
  const recentQuery = useQuery(recentSearchesQuery)
  const recent = indexers.length > 0 ? recentQuery.data ?? [] : []
  const activity = useQuery({ ...indexerActivityQuery, enabled: false })
  const cooldownEnds = useMemo(
    () => new Map((activity.data?.cooldownIndexers ?? []).filter(cooldown => cooldown.scopes.includes("query")).map(cooldown => [cooldown.indexerId, Date.parse(cooldown.cooldownEnd)])),
    [activity.data]
  )

  const [restored] = useState(() => restoreRun(queryClient))
  const [run, setRun] = useState(restored)
  const [query, setQuery] = useState(restored?.search.query ?? "")
  const [params, setParams] = useState<AdvancedParams>(restored?.search.params ?? {})
  const [pickedIndexers, setPickedIndexers] = useState<Set<number> | null>(() => restored && new Set(restored.search.indexerIds))
  const selectedIndexerIds = useMemo(
    () => new Set(indexers.filter(indexer => pickedIndexers === null || pickedIndexers.has(indexer.id)).map(indexer => indexer.id)),
    [indexers, pickedIndexers]
  )
  const [sort, setSort] = useState<ResultSort>(DEFAULT_SORT)
  const [adding, setAdding] = useState<Adding | null>(null)
  const [added, setAdded] = useState<AddedResults>(() => new Map())
  const [refreshAsk, setRefreshAsk] = useState(false)
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null)

  useEffect(() => {
    if (cooldownUntil === null) return
    const id = window.setTimeout(() => setCooldownUntil(null), Math.max(0, cooldownUntil - Date.now()))
    return () => window.clearTimeout(id)
  }, [cooldownUntil])

  const results = useQuery({
    queryKey: searchResultsKey(run),
    queryFn: run ? async (): Promise<SearchRunResult> => {
      const finish = (response: TorznabSearchResponse, streaming = false) => run.retry ? mergeRetry(run.retry.base, response, run.retry.indexerIds, streaming) : response
      const arrived: TorznabSearchResult[] = []
      try {
        const request = buildSearchRequest(runRequest(run))
        const response = streamResults ? await streamTorznabSearch(request, results => {
          arrived.push(...results)
          queryClient.setQueryData<SearchRunResult>(searchResultsKey(run), { run, response: finish({ results: [...arrived], total: arrived.length }, true) })
        }) : await api.searchTorznab(request)
        return { run, response: finish(response) }
      } finally {
        void queryClient.invalidateQueries({ queryKey: ["torznab", "search", "recent"] })
      }
    } : skipToken,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: RESULTS_KEPT_MS,
    retry: false,
    retryOnMount: false,
  })
  const shown = results.data
  const searching = run !== null && results.isFetching
  const stale = results.isPlaceholderData

  const categoryNames = useMemo(() => buildCategoryNames(indexers), [indexers])
  const categoryName = useCallback(
    (result: TorznabSearchResult) => categoryNames.get(result.categoryId) ?? (result.categoryName && Number.isNaN(Number(result.categoryName)) ? result.categoryName : t("results.categoryFallback", { id: result.categoryId })),
    [categoryNames, t]
  )

  const start = (next: SearchRun) => {
    lastRun = next
    setRun(next)
  }
  const searchFor = (submitted: SubmittedSearch) => start(newRun(submitted))

  const canSubmit = selectedIndexerIds.size > 0 && (query.trim() !== "" || activeAdvancedFields(type, params).length > 0)
  const submit = () => searchFor({ query, type, indexerIds: Array.from(selectedIndexerIds), params })

  const runRecent = (recentSearch: TorznabRecentSearch) => {
    const recentType = inferSearchTypeFromCategories(recentSearch.categories) ?? "movies"
    const restoredIds = resolveSuggestionIndexerIds(recentSearch.indexerIds, indexers.map(indexer => indexer.id))
    setQuery(recentSearch.query)
    setType(recentType)
    if (restoredIds) setPickedIndexers(restoredIds.size === indexers.length ? null : restoredIds)
    const indexerIds = Array.from(restoredIds ?? selectedIndexerIds)
    if (indexerIds.length > 0) searchFor({ query: recentSearch.query, type: recentType, indexerIds, params })
  }

  const searchAllIndexers = () => {
    setPickedIndexers(null)
    if (shown) searchFor({ ...shown.run.search, indexerIds: indexers.map(indexer => indexer.id), bypassCache: false })
  }

  const retryMissing = (indexerIds: number[]) => {
    if (shown) start(retryRun(shown, indexerIds))
  }

  const onAdd = useCallback((picked: TorznabSearchResult[], instanceId: number) => {
    const addable = picked.filter(result => result.downloadUrl)
    if (addable.length === 0) {
      toast.error(t("toast.noDownloadUrl"))
      return
    }
    setAdding({
      instanceId,
      keyByUrl: new Map(addable.map(result => [result.downloadUrl, resultKey(result)])),
      payload: {
        type: "url",
        urls: addable.map(result => result.downloadUrl),
        indexerByUrl: Object.fromEntries(addable.map(result => [result.downloadUrl, result.indexerId])),
      },
    })
  }, [t])

  const onDownload = useCallback((result: TorznabSearchResult) => {
    window.open(result.downloadUrl, "_blank", "noopener,noreferrer")
  }, [])

  const onOpenInfo = useCallback((result: TorznabSearchResult) => {
    try {
      const url = new URL(result.infoUrl ?? "")
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        toast.error(t("toast.invalidProtocol"))
        return
      }
      window.open(url.href, "_blank", "noopener,noreferrer")
    } catch {
      toast.error(t("toast.invalidUrl"))
    }
  }, [t])

  const actions = { instances, onAdd, onDownload, onOpenInfo }

  const allOff = indexersQuery.isSuccess && indexersQuery.data.length > 0 && indexers.length === 0
  const noIndexers = indexersQuery.isSuccess && indexersQuery.data.length === 0
  const onRefresh = () => setRefreshAsk(true)
  const refreshReady = cooldownUntil === null && !searching
  const addDialog = adding && {
    instanceId: adding.instanceId,
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) setAdding(null)
    },
    dropPayload: adding.payload,
    onDropPayloadConsumed: () => setAdding(current => current && { ...current, payload: null }),
    onAdded: (urls: string[]) => {
      const name = instances.find(instance => instance.id === adding.instanceId)?.name
      if (name !== undefined) setAdded(current => markAdded(current, urls, adding.keyByUrl, name))
    },
  }

  return (
    <Page title={t("common:pages.search.title")} description={t("common:pages.search.description")}>
      {indexersQuery.isLoadingError ? (
        <ErrorCard title={t("form.indexersFailed")} message={indexersQuery.error.message} retrying={indexersQuery.isFetching} onRetry={() => void indexersQuery.refetch()} />
      ) : noIndexers ? (
        <NoIndexers />
      ) : allOff ? (
        <AllIndexersOff count={indexersQuery.data.length} />
      ) : (
        <SearchForm
          query={query}
          onQueryChange={setQuery}
          type={type}
          onTypeChange={setType}
          typeReady={settled}
          params={params}
          onParamsChange={setParams}
          indexers={indexers}
          indexersPending={indexersQuery.isPending}
          cooldownEnds={cooldownEnds}
          selectedIndexerIds={selectedIndexerIds}
          onIndexersChange={ids => setPickedIndexers(ids.size === indexers.length ? null : ids)}
          recent={recent}
          pending={searching}
          canSubmit={canSubmit}
          onSubmit={submit}
          onRecent={runRecent}
        >
          {run === null && (indexersQuery.isPending || recentQuery.isPending
            ? <RecentPlaceholder />
            : <RecentSearches recent={recent.slice(0, RECENT_LIMIT)} onPick={runRecent} />)}
          {results.isError && run && (
            <ErrorCard inset title={t("results.failed")} message={results.error.message} onRetry={() => start(newRun({ ...run.search, bypassCache: false }, run.retry))} />
          )}
          {!results.isError && !shown && run && <Searching indexerIds={runIndexerIds(run)} />}
          {!results.isError && shown && (
            <>
              {searching && run && <SearchProgressBar indexerIds={runIndexerIds(run)} />}
              <div aria-busy={stale || undefined} className={cn("transition-opacity", stale && "opacity-60")}>
                {shown.response.results.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
                    <SearchIcon className="size-8 text-muted-foreground/60" />
                    <p className="font-medium">{shown.run.search.query.trim() ? t("results.noResultsFor", { query: shown.run.search.query.trim() }) : t("results.noResults")}</p>
                    <p className="max-w-md text-sm text-muted-foreground">{t("results.noResultsHint")}</p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {shown.response.partial === true && <PartialStatus jobId={shown.response.jobId} missingIndexerIds={shown.response.missingIndexerIds} retrying={searching} onRetry={retryMissing} />}
                      {indexers.some(indexer => !shown.run.search.indexerIds.includes(indexer.id)) && (
                        <Button type="button" variant="outline" size="sm" disabled={searching} onClick={searchAllIndexers}>
                          <Server className="size-3.5" />
                          {t("results.searchAllIndexers")}
                        </Button>
                      )}
                      {shown.response.cache && <RefreshButton ready={refreshReady} cooldownUntil={cooldownUntil} onRefresh={onRefresh} />}
                    </div>
                  </div>
                ) : (
                  <SearchResults
                    key={`${shown.run.search.type}:${shown.run.search.query.trim()}`}
                    results={shown.response.results}
                    cache={shown.response.cache}
                    partial={shown.response.partial === true}
                    jobId={shown.response.jobId}
                    missingIndexerIds={shown.response.missingIndexerIds}
                    onRetryMissing={retryMissing}
                    added={added}
                    categoryName={categoryName}
                    sort={sort}
                    onSortChange={setSort}
                    onRefresh={onRefresh}
                    refreshReady={refreshReady}
                    refreshCooldownUntil={cooldownUntil}
                    searching={searching}
                    {...actions}
                  />
                )}
              </div>
            </>
          )}
        </SearchForm>
      )}

      {addDialog && <AddTorrentDialog key={addDialog.instanceId} {...addDialog} />}

      <ConfirmDialog
        open={refreshAsk}
        onOpenChange={setRefreshAsk}
        title={t("refreshDialog.title")}
        description={t("refreshDialog.description")}
        confirmLabel={t("refreshDialog.refreshNow")}
        reversible
        onConfirm={() => {
          setRefreshAsk(false)
          setCooldownUntil(Date.now() + REFRESH_COOLDOWN_MS)
          if (shown) searchFor({ ...shown.run.search, bypassCache: true })
        }}
      />
    </Page>
  )
}

function ErrorCard({ title, message, retrying = false, inset = false, onRetry }: { title: string; message: string; retrying?: boolean; inset?: boolean; onRetry: () => void }) {
  const { t } = useTranslation("search")
  const content = (
    <>
      <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm break-words text-muted-foreground">{message}</p>
      </div>
      <Button type="button" variant="outline" size="sm" pending={retrying} onClick={onRetry}>{t("results.retry")}</Button>
    </>
  )
  if (inset) return <div className="flex items-start gap-3 px-4 py-4 sm:px-6">{content}</div>
  return <Card className="flex-row items-start gap-3 border-destructive/40 px-4 py-4 sm:px-6">{content}</Card>
}

function RecentPlaceholder() {
  return (
    <div aria-busy="true" className="pt-3">
      <Skeleton className="mx-4 mb-2 h-3 w-28 sm:mx-6" />
      {[<Skeleton key="1" className="h-3.5 w-48" />, <Skeleton key="2" className="h-3.5 w-36" />, <Skeleton key="3" className="h-3.5 w-56" />].map(title => (
        <div key={title.key} className="flex items-center gap-3 px-4 py-2.5 sm:px-6">
          <Skeleton className="size-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            {title}
            <Skeleton className="h-2.5 w-32" />
          </div>
        </div>
      ))}
    </div>
  )
}

function RecentSearches({ recent, onPick }: { recent: TorznabRecentSearch[]; onPick: (search: TorznabRecentSearch) => void }) {
  const { t } = useTranslation("search")
  if (recent.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
        <SearchIcon className="size-8 text-muted-foreground/60" />
        <p className="font-medium">{t("results.idleTitle")}</p>
        <p className="max-w-md text-sm text-muted-foreground">{t("results.idleHint")}</p>
      </div>
    )
  }
  return (
    <>
      <p className="px-4 pt-3 pb-1 text-xs font-medium text-muted-foreground sm:px-6">{t("form.recentSearches")}</p>
      <ul>
        {recent.map(search => (
          <li key={search.cacheKey}>
            <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/50 sm:px-6" onClick={() => onPick(search)}>
              <History className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <TruncatedText className="block text-sm font-medium">{search.query}</TruncatedText>
                <span className="block truncate text-xs text-muted-foreground"><RecentMeta search={search} /></span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

function NoIndexers() {
  const { t } = useTranslation("search")
  return (
    <Card className="items-center gap-3 px-4 py-12 text-center">
      <Server className="size-8 text-muted-foreground/60" />
      <p className="font-medium">{t("form.noIndexersTitle")}</p>
      <p className="max-w-md text-sm text-muted-foreground">{t("form.noIndexersBody")}</p>
      <Button asChild size="sm">
        <Link to="/settings" search={{ tab: "indexers" }}>{t("form.noIndexersAction")}</Link>
      </Button>
    </Card>
  )
}

function AllIndexersOff({ count }: { count: number }) {
  const { t } = useTranslation("search")
  return (
    <Card className="items-center gap-3 px-4 py-12 text-center">
      <Server className="size-8 text-muted-foreground/60" />
      <p className="font-medium">{t("form.allOffTitle", { count })}</p>
      <p className="max-w-md text-sm text-muted-foreground">{t("form.allOffBody")}</p>
      <Button asChild size="sm">
        <Link to="/settings" search={{ tab: "indexers" }}>{t("form.allOffAction")}</Link>
      </Button>
    </Card>
  )
}
