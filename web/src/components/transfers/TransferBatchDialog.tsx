/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { Button } from "@/components/ui/button"
import { LoadingNote } from "@/components/ui/loading-note"
import { useDebounce } from "@/hooks/useDebounce"
import { useInstances } from "@/hooks/useInstances"
import { useIncognito } from "@/lib/incognito"
import { actionTargetRequest, type ActionTarget } from "@/lib/torrent-selection"
import { transferBatchesQueryKey, transfersApi, type TransferBatchRequest } from "@/lib/transfers-api"
import { cn, formatBytes } from "@/lib/utils"
import { keepPreviousData, skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ShieldCheck } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Note, Planning, Warnings } from "./TransferDialog"
import { TransferForm } from "./TransferForm"
import { emptyTransferChoices, emptyTransferForm, transferChoicesOf, type TransferFormValue } from "./transfer-form-value"
import { useInstanceName } from "./use-instance-name"

function summaryRequestOf(request: TransferBatchRequest): TransferBatchRequest {
  return {
    ...emptyTransferChoices,
    sourceInstanceId: request.sourceInstanceId,
    targetInstanceId: request.targetInstanceId,
    savePath: request.savePath,
    savePathFromSource: request.savePathFromSource,
    category: request.category,
    categoryFromSource: request.categoryFromSource,
    way: request.way,
    hashes: request.hashes,
    targets: request.targets,
    selectAll: false,
  }
}

function sameList<T>(a: T[] | undefined, b: T[] | undefined, same: (x: T, y: T) => boolean): boolean {
  return a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => same(x, b[i])))
}

function sameSummaryRequest(a: TransferBatchRequest, b: TransferBatchRequest): boolean {
  return a.sourceInstanceId === b.sourceInstanceId && a.targetInstanceId === b.targetInstanceId && a.savePath === b.savePath &&
    a.savePathFromSource === b.savePathFromSource && a.category === b.category && a.categoryFromSource === b.categoryFromSource && a.way === b.way &&
    sameList(a.hashes, b.hashes, (x, y) => x === y) &&
    sameList(a.targets, b.targets, (x, y) => x.instanceId === y.instanceId && x.hash === y.hash)
}

interface TransferBatchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onStarted: () => void
  sourceInstanceId: number
  actionTarget: ActionTarget
}

export function TransferBatchDialog({ open, onOpenChange, onStarted, sourceInstanceId, actionTarget }: TransferBatchDialogProps) {
  const { t } = useTranslation("transfers")
  const incognito = useIncognito()
  const instanceName = useInstanceName()
  const queryClient = useQueryClient()
  const { instances } = useInstances()
  const targets = useMemo(() => instances?.filter(instance => instance.id !== sourceInstanceId), [instances, sourceInstanceId])
  const [value, setValue] = useState<TransferFormValue>(emptyTransferForm)
  const selection = useMemo(() => {
    const request = actionTargetRequest(actionTarget)
    return request.selectAll ? null : { hashes: request.hashes, targets: request.targets }
  }, [actionTarget])

  const request = useMemo<TransferBatchRequest | null>(() => {
    const choices = transferChoicesOf(value, sourceInstanceId)
    return choices && selection && { ...choices, ...selection, selectAll: false }
  }, [value, sourceInstanceId, selection])
  const summaryInput = useMemo(() => request && summaryRequestOf(request), [request])
  const debounced = useDebounce(summaryInput, 400)
  const summary = useQuery({
    queryKey: ["transfers", "batchSummary", debounced],
    queryFn: open && debounced ? async () => ({ ...await transfersApi.batchSummary(debounced), targetInstanceId: debounced.targetInstanceId }) : skipToken,
    retry: false,
    placeholderData: keepPreviousData,
    refetchInterval: query => query.state.data?.bytesKnown === false ? 2000 : false,
  })

  const start = useMutation({
    mutationFn: (req: TransferBatchRequest) => transfersApi.startBatch(req),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: transferBatchesQueryKey }),
    onError: (error: Error) => toast.error(t("actions.failed", { message: incognito.reason(error.message) })),
  })

  const closeAfterStart = () => {
    onStarted()
    onOpenChange(false)
  }

  const settled = summaryInput !== null && debounced !== null && sameSummaryRequest(summaryInput, debounced)
  const sizing = summary.data?.bytesKnown === false
  const current = settled && summary.isSuccess && (!summary.isFetching || sizing) && !summary.isPlaceholderData
  const shown = summary.data && request ? summary.data : null
  const loading = request !== null && (!shown || !current) && !summary.isError
  const target = request ? instanceName(request.targetInstanceId) : ""

  const warnings: string[] = []
  const short = shown !== null && shown.bytesKnown && shown.freeKnown && shown.free < shown.bytes
  if (short) warnings.push(t("summary.notEnoughSpace"))
  if (shown?.noFileAccess) warnings.push(t("summary.noFileAccess", { instance: instanceName(shown.targetInstanceId) }))

  const figures = [
    { label: t("summary.torrents"), text: shown ? String(shown.torrents) : undefined },
    { label: t("summary.way"), text: shown ? t([`ways.${shown.way}`, "ways.fallback"]) : undefined },
    { label: t("batch.uniqueSize"), text: shown?.bytesKnown ? formatBytes(shown.bytes) : undefined },
    {
      label: t("summary.free"),
      text: shown ? (shown.freeKnown ? formatBytes(shown.free) : t("summary.unknown")) : undefined,
      warning: short,
    },
  ]
  const createsCategories = value.categoryFromSource || value.category !== ""

  const note = (
    <div className={cn("space-y-1 transition-opacity", shown && !current && "opacity-50")}>
      {warnings.length > 0 ? <Warnings warnings={warnings} /> : (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{t("dialog.verified")}</span>
        </p>
      )}
    </div>
  )

  return (
    <ResponsiveDialog
      kind="form"
      size="xl"
      open={open}
      onOpenChange={onOpenChange}
      title={<span className="flex items-center gap-2">{t("dialog.title")}<BetaBadge /></span>}
      description={t("batch.from", { instance: instanceName(sourceInstanceId) })}
      footer={(
        <DialogActions note={note}>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("dialog.cancel")}</Button>
          <Button
            className="sm:min-w-36"
            disabled={!current || request === null}
            pending={start.isPending}
            onClick={() => request && start.mutate(request, { onSuccess: closeAfterStart })}
          >
            {start.isPending ? t("dialog.starting") : t("dialog.start")}
          </Button>
        </DialogActions>
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <TransferForm value={value} onChange={setValue} targets={targets} />
        <section
          aria-labelledby="transfer-batch-summary-title"
          aria-busy={loading}
          className="flex flex-col self-start overflow-hidden rounded-lg border bg-muted/20"
        >
          <div className="flex items-center justify-between gap-2 px-4 pt-3">
            <h3 id="transfer-batch-summary-title" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("summary.title")}</h3>
            {loading && <Planning />}
          </div>
          {request === null ? (
            <p className="px-4 pt-3 pb-4 text-sm text-muted-foreground">{t("summary.pickTarget")}</p>
          ) : summary.isError ? (
            <p role="alert" className="px-4 pt-3 pb-4 text-sm text-destructive [overflow-wrap:anywhere]">
              {t("summary.refused", { message: incognito.reason(summary.error.message) })}
            </p>
          ) : (
            <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3 px-4 pt-3 pb-4 transition-opacity", shown && !current && "opacity-50")}>
              {figures.map(({ label, text, warning }) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className={cn("mt-0.5 truncate text-sm font-medium leading-5 tabular-nums", warning && "text-warning")}>
                    {text ?? <span aria-hidden="true" className="block h-5 w-16"><LoadingNote pulse className="block size-full rounded bg-muted" /></span>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <div className="space-y-1.5 border-t px-4 py-3">
            <Note>{t("batch.plan")}</Note>
            {request !== null && createsCategories && <Note>{t("batch.newCategories", { instance: target })}</Note>}
            {shown && !shown.freeKnown && <Note>{t("summary.freeUnknown")}</Note>}
            {shown?.freeKnown && shown.otherFolders && <Note>{t("batch.freeAt", { folder: incognito.savePath(shown.freeAt) })}</Note>}
          </div>
        </section>
      </div>
    </ResponsiveDialog>
  )
}
