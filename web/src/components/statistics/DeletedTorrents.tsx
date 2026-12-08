/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListFilter } from "@/components/kit/ListFilter"
import { TablePlaceholder } from "@/components/kit/Placeholder"
import { SectionError } from "@/components/kit/Section"
import { LIST_FILTER_ALL, useListFilter, type ListFilterPick } from "@/components/kit/use-list-filter"
import { PAGE_ROWS, Pager } from "@/components/statistics/Pager"
import { TableCardHeader } from "@/components/statistics/TableCard"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { TorrentName } from "@/components/ui/torrent-name"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { useTrackerGroupIcon } from "@/hooks/useTrackerGroupName"
import { api } from "@/lib/api"
import { HISTORY_WRITE_MS } from "@/lib/statistics"
import { useIncognito } from "@/lib/incognito"
import { cn, formatBytes, formatDuration } from "@/lib/utils"
import type { TransferHistoryCauseFilter, TransferHistoryCauseKind, TransferHistoryDeleteEvent, TransferHistoryDeletesAnswer, TransferHistoryInstance } from "@/types"
import { useQueries, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { ArchiveRestore, ChevronDown, ChevronRight, KeyRound, Loader2, Unplug, User, Zap } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { useTranslation } from "react-i18next"

export const DELETES_PAGE = 50

const PHONE_ROWS = 5
const PHONE_MORE = 10

const CAUSE_FILTERS = ["automation", "user", "other"] as const satisfies readonly TransferHistoryCauseFilter[]

type CauseFilter = typeof CAUSE_FILTERS[number]

const CAUSE_FILTER_LABEL_KEYS = {
  automation: "deletes.filters.automation",
  user: "deletes.filters.user",
  other: "deletes.filters.other",
} as const satisfies Record<CauseFilter, string>

const SERVER_CAUSES: readonly TransferHistoryCauseFilter[] = ["", ...CAUSE_FILTERS]

function serverCause(pick: ListFilterPick<CauseFilter>): TransferHistoryCauseFilter {
  return pick === LIST_FILTER_ALL ? "" : pick
}

const CAUSES = {
  automation: { icon: Zap, labelKey: "deletes.causes.automation" },
  user: { icon: User, labelKey: "deletes.causes.user" },
  backupRestore: { icon: ArchiveRestore, labelKey: "deletes.causes.backupRestore" },
  clientProxy: { icon: KeyRound, labelKey: "deletes.causes.clientProxy" },
  outside: { icon: Unplug, labelKey: "deletes.causes.outside" },
} as const satisfies Record<TransferHistoryCauseKind, { icon: typeof Zap; labelKey: string }>

interface InstanceDelete extends TransferHistoryDeleteEvent {
  instanceId: number
  timeMs: number
}

interface DeletesPages {
  deletes?: InstanceDelete[]
  counts?: TransferHistoryDeletesAnswer["counts"]
  error?: Error
  failed: UseQueryResult<TransferHistoryDeletesAnswer>[]
  loadingMore: boolean
  retry: () => void
}

function deletesQuery(instanceId: number, period: { from?: Date; to: Date }, cause: TransferHistoryCauseFilter, page: number) {
  return {
    queryKey: ["transfer-history", "deletes", instanceId, cause, period.from?.toISOString(), period.to.toISOString(), page],
    queryFn: () => api.getTransferHistoryDeletes(instanceId, { from: period.from, to: period.to, cause, limit: DELETES_PAGE, offset: page * DELETES_PAGE }),
  }
}

function useDeletesPages(instances: TransferHistoryInstance[], period: { from?: Date; to: Date }, cause: TransferHistoryCauseFilter, pages: number): DeletesPages {
  const combine = useCallback((results: UseQueryResult<TransferHistoryDeletesAnswer>[]): DeletesPages => {
    const answer = (instance: number, page: number) => results[instance * pages + page]?.data
    let loaded = 0
    while (loaded < pages && instances.every((_, index) => answer(index, loaded))) {
      loaded++
    }
    const unique = new Map(instances.flatMap((instance, index) => Array.from({ length: loaded }, (_, page) => answer(index, page)!.deletes.map(event => [
      `${instance.instanceId}:${event.hash}:${event.time}`,
      { ...event, instanceId: instance.instanceId, timeMs: Date.parse(event.time) },
    ] as const)).flat()))
    const deletes = [...unique.values()].sort((a, b) => b.timeMs - a.timeMs)
    return {
      deletes: loaded > 0 ? deletes.slice(0, loaded * DELETES_PAGE) : undefined,
      counts: loaded > 0 ? instances.reduce((sum, _, index) => {
        const counts = answer(index, 0)!.counts
        return { automation: sum.automation + counts.automation, user: sum.user + counts.user, other: sum.other + counts.other }
      }, { automation: 0, user: 0, other: 0 }) : undefined,
      error: results.find(result => result.error)?.error ?? undefined,
      failed: results.filter(result => result.error),
      loadingMore: loaded > 0 && results.some(result => result.isFetching),
      retry: () => results.filter(result => result.error).forEach(result => void result.refetch()),
    }
  }, [instances, pages])
  return useQueries({
    queries: instances.flatMap(instance => Array.from({ length: pages }, (_, page) => deletesQuery(instance.instanceId, period, cause, page))),
    combine,
  })
}

export function DeletedTorrentsHeader({ children }: { children?: ReactNode }) {
  const { t } = useTranslation("statistics")
  return <TableCardHeader title={t("deletes.title")} description={t("deletes.description")}>{children}</TableCardHeader>
}

interface DeletedTorrentsProps {
  scope: string
  instances: TransferHistoryInstance[]
  period: { from?: Date; to: Date }
  displayGroup: (group: string) => string
}

export function DeletedTorrents({ scope, instances, period, displayGroup }: DeletedTorrentsProps) {
  const { t, i18n } = useTranslation("statistics")
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { formatISOTimestamp } = useDateTimeFormatters()
  const incognito = useIncognito()
  const groupIcon = useTrackerGroupIcon()
  const narrow = useIsPhone()
  const body = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<{ scope: string; height: number }>()
  const holdHeight = () => setHeld(body.current ? { scope, height: body.current.offsetHeight } : undefined)
  const causeFilter = useListFilter("deleted-torrents", CAUSE_FILTERS, { onPick: holdHeight })
  const cause = serverCause(causeFilter.value)
  const [fullNames, setFullNames] = useState<ReadonlySet<string>>(new Set())
  const [cutRows, setCutRows] = useState<ReadonlySet<string>>(new Set())
  const [paging, setPaging] = useState({ scope, cause, pages: 1 })
  const pages = paging.scope === scope && paging.cause === cause ? paging.pages : 1
  const loaded = useDeletesPages(instances, period, cause, pages)
  const [kept, setKept] = useState<{ scope: string; cause: TransferHistoryCauseFilter; pages: DeletesPages }>()
  if (loaded.deletes && (kept?.pages !== loaded || kept.cause !== cause || kept.scope !== scope)) {
    setKept({ scope, cause, pages: loaded })
  }
  const keep = !loaded.deletes && !loaded.error && kept?.scope === scope
  const shownCause = keep ? kept.cause : cause
  const shownView = `${scope}:${shownCause}`
  const stale = shownCause !== cause
  const { deletes, counts, error, failed, loadingMore, retry } = keep ? kept.pages : loaded
  const instanceNames = instances.length > 1 ? new Map(instances.map(instance => [instance.instanceId, instance.name])) : undefined
  const formatCount = useMemo(() => new Intl.NumberFormat(locale), [locale])

  const countOf = (filter: TransferHistoryCauseFilter) => counts && (filter === "" ? counts.automation + counts.user + counts.other : counts[filter])
  const total = countOf(shownCause)
  const [phoneRows, setPhoneRows] = useState({ view: shownView, count: PHONE_ROWS })
  if (phoneRows.view !== shownView) {
    setPhoneRows({ view: shownView, count: PHONE_ROWS })
  }
  const [paged, setPaged] = useState({ view: shownView, page: 0 })
  if (paged.view !== shownView) {
    setPaged({ view: shownView, page: 0 })
  }
  const wantedPage = paged.view === shownView ? paged.page : 0
  const page = Math.min(wantedPage, Math.max(0, Math.ceil((deletes?.length ?? 0) / PAGE_ROWS) - 1))
  const rows = narrow
    ? deletes?.slice(0, phoneRows.view === shownView ? phoneRows.count : PHONE_ROWS)
    : deletes?.slice(page * PAGE_ROWS, (page + 1) * PAGE_ROWS)
  const footer = useRef<HTMLDivElement>(null)
  const next = (rows?.length ?? 0) + PHONE_MORE
  const waiting = loadingMore && (narrow ? next > (deletes?.length ?? 0) : wantedPage > page)
  const loadTo = (count: number) => {
    const loaded = deletes?.length ?? 0
    if (count <= loaded) {
      return
    }
    if (error) {
      retry()
    } else if (total !== undefined && loaded < total) {
      setPaging({ scope, cause, pages: pages + 1 })
    }
  }
  const showMore = () => {
    setPhoneRows({ view: shownView, count: next })
    loadTo(next)
  }

  const queryClient = useQueryClient()
  const preloaded = useRef<string>(undefined)
  const firstLoaded = loaded.deletes !== undefined
  useEffect(() => {
    if (!firstLoaded || preloaded.current === scope) {
      return
    }
    preloaded.current = scope
    for (const other of SERVER_CAUSES) {
      for (const instance of other === cause ? [] : instances) {
        void queryClient.prefetchQuery({ ...deletesQuery(instance.instanceId, period, other, 0), staleTime: HISTORY_WRITE_MS })
      }
    }
  }, [firstLoaded, scope, cause, instances, period, queryClient])

  const minHeight = held?.scope === scope ? held.height : undefined
  useEffect(() => {
    if (minHeight === undefined || stale || waiting) {
      return
    }
    const release = () => {
      const node = content.current
      if (!node || node.getBoundingClientRect().bottom >= window.innerHeight || node.offsetHeight >= minHeight) {
        setHeld(undefined)
      }
    }
    release()
    window.addEventListener("scroll", release, { capture: true, passive: true })
    window.addEventListener("resize", release)
    return () => {
      window.removeEventListener("scroll", release, { capture: true })
      window.removeEventListener("resize", release)
    }
  }, [minHeight, stale, waiting])

  const table = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = table.current
    if (!narrow || !node) {
      return
    }
    const measure = () => {
      const cut = new Set<string>()
      for (const row of node.querySelectorAll<HTMLElement>("tr[data-delete]")) {
        if ([...row.querySelectorAll("span[data-slot=truncated-text]")].some(span => span.scrollHeight > span.clientHeight + 1 || span.scrollWidth > span.clientWidth + 1)) {
          cut.add(row.dataset.delete!)
        }
      }
      setCutRows(last => last.size === cut.size && [...cut].every(key => last.has(key)) ? last : cut)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [narrow, rows, fullNames])

  return (
    <>
      <DeletedTorrentsHeader>
        <ListFilter
          filter={causeFilter}
          label={t("deletes.filters.label")}
          options={CAUSE_FILTERS.map(value => ({ value, label: t(CAUSE_FILTER_LABEL_KEYS[value]), count: counts?.[value] }))}
        />
      </DeletedTorrentsHeader>
      <div ref={body} style={{ minHeight }}>
        <div ref={content} aria-busy={stale} className={cn("transition-opacity", stale && "pointer-events-none opacity-60")}>
          {error && !rows ? (
            <div className="border-t px-4 pt-4 sm:px-6"><SectionError queries={failed} /></div>
          ) : !rows ? (
            <TablePlaceholder rows={narrow ? PHONE_ROWS : 10} className="border-t" />
          ) : rows.length === 0 ? (
            <div className="flex h-24 items-center justify-center border-t px-4 text-sm text-muted-foreground sm:px-6">{t("deletes.empty")}</div>
          ) : (
            <div ref={table} className="@container border-t">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="hidden pl-6 @xl:table-cell">{t("deletes.columns.time")}</TableHead>
                    <TableHead className="w-full pl-4 sm:pl-6 @xl:pl-2">{t("topTorrents.columns.torrent")}</TableHead>
                    <TableHead className="hidden @4xl:table-cell">{t("table.columns.tracker")}</TableHead>
                    <TableHead className="hidden @2xl:table-cell">{t("deletes.columns.cause")}</TableHead>
                    <TableHead className="pr-4 text-right sm:pr-6 @4xl:pr-2">{t("deletes.columns.uploaded")}</TableHead>
                    <TableHead className="hidden text-right @4xl:table-cell">{t("deletes.columns.ratio")}</TableHead>
                    <TableHead className="hidden pr-6 text-right @4xl:table-cell">{t("deletes.columns.seeded")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(event => {
                    const name = incognito.torrentName(event)
                    const key = `${event.instanceId}:${event.hash}:${event.time}`
                    const full = fullNames.has(key)
                    const cause = <Cause kind={event.cause.kind} name={event.cause.name} wrap={full} openOnTap={!narrow} />
                    const ratio = event.ratio === undefined ? "–" : event.ratio.toFixed(2)
                    const seeded = event.seedingSeconds === undefined ? "–" : formatDuration(event.seedingSeconds)
                    const time = formatISOTimestamp(event.time)
                    const tracker = `${displayGroup(event.trackerGroup)}${instanceNames ? ` · ${instanceNames.get(event.instanceId)}` : ""}`
                    const icon = groupIcon(event.trackerGroup)
                    const trackerIcon = icon ? <TrackerIconImage {...icon} /> : <span className="size-4 shrink-0" />
                    const toggle = () => setFullNames(names => {
                      const next = new Set(names)
                      if (full) {
                        next.delete(key)
                      } else {
                        next.add(key)
                      }
                      return next
                    })
                    const line = narrow ? "pl-5.5" : undefined
                    const opens = narrow && (full || cutRows.has(key))
                    return (
                      <TableRow key={key} data-delete={key} className={cn(opens && "cursor-pointer", full && "bg-muted hover:bg-muted")} onClick={opens ? toggle : undefined}>
                        <TableCell className="hidden whitespace-nowrap pl-6 align-top text-muted-foreground @xl:table-cell">{time}</TableCell>
                        <TableCell className="w-full max-w-0 pl-4 font-medium sm:pl-6 @xl:pl-2">
                          {opens ? (
                            <button type="button" aria-expanded={full} className="flex w-full min-w-0 items-start gap-2 text-left">
                              {full ? <ChevronDown className="mt-1 size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-1 size-3.5 shrink-0 text-muted-foreground" />}
                              <TorrentName name={name} openOnTap={false} className={cn("min-w-0", !full && "line-clamp-2")} />
                            </button>
                          ) : narrow ? (
                            <div className="flex w-full min-w-0 items-start gap-2">
                              <span className="mt-1 size-3.5 shrink-0" aria-hidden />
                              <TorrentName name={name} className="min-w-0 line-clamp-2" />
                            </div>
                          ) : <TorrentName name={name} className="line-clamp-2 @4xl:line-clamp-1" />}
                          <div className={cn("flex min-w-0 items-center gap-1.5 text-xs font-normal text-muted-foreground @4xl:hidden", line)}>{trackerIcon}<TruncatedText wrap={full} openOnTap={!narrow} className={cn(full && "min-w-0 whitespace-normal [overflow-wrap:anywhere]")}>{tracker}</TruncatedText></div>
                          <div className={cn("text-xs font-normal @2xl:hidden", line)}><Cause kind={event.cause.kind} name={event.cause.name} wrap={full} openOnTap={!narrow} /></div>
                          <div className={cn("text-xs font-normal text-muted-foreground tabular-nums @4xl:hidden", line)}>{t("deletes.final", { ratio, seeded })}</div>
                        </TableCell>
                        <TableCell className="hidden max-w-64 align-top text-muted-foreground @4xl:table-cell"><span className="flex items-center gap-1.5">{trackerIcon}<TruncatedText>{tracker}</TruncatedText></span></TableCell>
                        <TableCell className="hidden max-w-64 align-top @2xl:table-cell">{cause}</TableCell>
                        <TableCell className="pr-4 text-right align-top tabular-nums sm:pr-6 @4xl:pr-2">
                          {formatBytes(event.uploaded)}
                          <div className="ml-auto max-w-24 whitespace-normal text-xs text-muted-foreground @xl:hidden">{time}</div>
                        </TableCell>
                        <TableCell className="hidden text-right align-top tabular-nums @4xl:table-cell">{ratio}</TableCell>
                        <TableCell className="hidden pr-6 text-right align-top tabular-nums @4xl:table-cell">{seeded}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
              {narrow ? (
                <div ref={footer} className="flex flex-wrap items-center justify-between gap-2 border-t px-4 pt-3 text-xs text-muted-foreground sm:px-6">
                  <span>{t("deletes.shown", { shown: formatCount.format(rows.length), total: formatCount.format(total ?? rows.length) })}</span>
                  {error && <span className="text-destructive">{t("errors.load", { message: error.message })}</span>}
                  <div className="flex gap-2">
                    {rows.length > PHONE_ROWS && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          flushSync(() => setPhoneRows({ view: shownView, count: PHONE_ROWS }))
                          footer.current?.scrollIntoView({ block: "nearest" })
                        }}
                      >
                        {t("table.showFewer")}
                      </Button>
                    )}
                    {total !== undefined && rows.length < total && (
                      <Button variant="outline" size="sm" disabled={waiting} onClick={showMore}>
                        {waiting && <Loader2 className="size-3.5 animate-spin" />}
                        {t("deletes.more")}
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <Pager
                  page={page}
                  total={total ?? rows.length}
                  waiting={waiting}
                  onPageChange={target => {
                    holdHeight()
                    setPaged({ view: shownView, page: target })
                    loadTo((target + 1) * PAGE_ROWS)
                  }}
                >
                  {error && <span className="text-destructive">{t("errors.load", { message: error.message })}</span>}
                </Pager>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

function Cause({ kind, name, wrap = false, openOnTap }: { kind: TransferHistoryCauseKind; name?: string; wrap?: boolean; openOnTap: boolean }) {
  const { t } = useTranslation("statistics")
  const { icon: Icon, labelKey } = CAUSES[kind]
  if (wrap) {
    return (
      <span className="block whitespace-normal [overflow-wrap:anywhere]">
        <Icon className="mr-1.5 inline size-3.5 align-[-2px] text-muted-foreground" />
        {t(labelKey)}
        {name && <span className="text-muted-foreground"> · {name}</span>}
      </span>
    )
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 whitespace-nowrap">{t(labelKey)}</span>
      {name && <TruncatedText openOnTap={openOnTap} className="min-w-0 text-muted-foreground">· {name}</TruncatedText>}
    </span>
  )
}
