/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SectionError } from "@/components/kit/Section"
import { Alert, AlertDescription } from "@/components/ui/alert"
import type { UseQueryResult } from "@tanstack/react-query"
import { StableText } from "@/components/display-profiles/StableText"
import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { getRuleSkipReason } from "@/components/query-builder/constants"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { PathCell } from "@/components/ui/path-cell"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { previewRowCount } from "@/lib/delete-wait"
import { useIncognito } from "@/lib/incognito"
import { getStateLabel } from "@/lib/torrent-state-utils"
import { cn, formatBytes, formatDurationCompact, getRatioColor } from "@/lib/utils"
import type { useWorkflowPreview } from "@/hooks/useWorkflowPreview"
import type { GlobalCheckResult, AutomationPreviewTorrent, PreviewView, RuleCondition } from "@/types"
import { Download } from "lucide-react"
import { useId, useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"
import { Skeleton } from "@/components/ui/skeleton"
import { TablePlaceholder } from "@/components/kit/Placeholder"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DeleteFilesBadge, DeleteWhenCell } from "./DeletePreviewCounts"

interface WorkflowPreviewDialogProps {
  onOpenChange: (open: boolean) => void
  title: string
  description: React.ReactNode
  preview: ReturnType<typeof useWorkflowPreview>["preview"]
  condition?: RuleCondition | null
  onConfirm: () => void
  confirmLabel: string
  withoutPreview: { label: string; hint: string }
  isConfirming: boolean
  destructive?: boolean
  showPreviewViewToggle?: boolean
  showScore?: boolean
  dryRun?: boolean
  onDryRunChange?: (dryRun: boolean) => void
  instancePicker?: React.ReactNode
  tagCheck?: UseQueryResult<GlobalCheckResult>
}

export function DryRunToggle({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  const { t } = useTranslation("instances")
  const id = useId()
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={id} className="cursor-pointer">{t("preferences.workflowDialog.footer.dryRun")}</Label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

function extractConditionFields(cond: RuleCondition | null | undefined): Set<string> {
  const fields = new Set<string>()
  if (!cond) return fields

  if (cond.field) {
    fields.add(cond.field)
  }

  if (cond.conditions) {
    for (const child of cond.conditions) {
      for (const f of extractConditionFields(child)) {
        fields.add(f)
      }
    }
  }

  return fields
}

type ColumnDef = {
  key: string
  header: string
  align: "left" | "right" | "center"
  triggerFields: string[]
  render: (t: AutomationPreviewTorrent) => React.ReactNode
}

function createDynamicColumns(
  t: ReturnType<typeof useTranslation>["t"],
  translateTorrentState: (value: string) => string,
  translateHardlinkScope: (value: string) => string
): ColumnDef[] {
  return [
    {
      key: "numComplete",
      header: t("preferences.workflowPreview.seeders"),
      align: "right",
      triggerFields: ["NUM_COMPLETE", "NUM_SEEDS"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground">
          {torrent.numComplete}
          {torrent.numSeeds > 0 && <span className="text-xs ml-1">({torrent.numSeeds})</span>}
        </span>
      ),
    },
    {
      key: "numIncomplete",
      header: t("preferences.workflowPreview.leechers"),
      align: "right",
      triggerFields: ["NUM_INCOMPLETE", "NUM_LEECHS"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground">
          {torrent.numIncomplete}
          {torrent.numLeechs > 0 && <span className="text-xs ml-1">({torrent.numLeechs})</span>}
        </span>
      ),
    },
    {
      key: "progress",
      header: t("preferences.workflowPreview.progress"),
      align: "right",
      triggerFields: ["PROGRESS"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground">
          {(torrent.progress * 100).toFixed(1)}%
        </span>
      ),
    },
    {
      key: "availability",
      header: t("preferences.workflowPreview.availability"),
      align: "right",
      triggerFields: ["AVAILABILITY"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground">
          {torrent.availability.toFixed(2)}
        </span>
      ),
    },
    {
      key: "addedAge",
      header: t("preferences.workflowPreview.added"),
      align: "right",
      triggerFields: ["ADDED_ON", "ADDED_ON_AGE"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground whitespace-nowrap">
          {formatDurationCompact(Math.floor(Date.now() / 1000) - torrent.addedOn)}
        </span>
      ),
    },
    {
      key: "completedAge",
      header: t("preferences.workflowPreview.completed"),
      align: "right",
      triggerFields: ["COMPLETION_ON", "COMPLETION_ON_AGE"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground whitespace-nowrap">
          {torrent.completionOn > 0 ? formatDurationCompact(Math.floor(Date.now() / 1000) - torrent.completionOn) : "-"}
        </span>
      ),
    },
    {
      key: "lastActivityAge",
      header: t("preferences.workflowPreview.inactive"),
      align: "right",
      triggerFields: ["LAST_ACTIVITY", "LAST_ACTIVITY_AGE"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground whitespace-nowrap">
          {torrent.lastActivity > 0 ? formatDurationCompact(Math.floor(Date.now() / 1000) - torrent.lastActivity) : "-"}
        </span>
      ),
    },
    {
      key: "timeActive",
      header: t("preferences.workflowPreview.active"),
      align: "right",
      triggerFields: ["TIME_ACTIVE"],
      render: (torrent) => (
        <span className="font-mono text-muted-foreground whitespace-nowrap">
          {formatDurationCompact(torrent.timeActive)}
        </span>
      ),
    },
    {
      key: "state",
      header: t("preferences.workflowPreview.state"),
      align: "center",
      triggerFields: ["STATE"],
      render: (torrent) => (
        <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
          {translateTorrentState(torrent.state)}
        </span>
      ),
    },
    {
      key: "hardlinkScope",
      header: t("preferences.workflowPreview.hardlinks"),
      align: "center",
      triggerFields: ["HARDLINK_SCOPE"],
      render: (torrent) => (
        torrent.hardlinkScope ? (
          <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
            {translateHardlinkScope(torrent.hardlinkScope)}
          </span>
        ) : null
      ),
    },
    {
      key: "hardlinkCrossScope",
      header: t("preferences.workflowPreview.hardlinksCross"),
      align: "center",
      triggerFields: ["HARDLINK_SCOPE_CROSS"],
      render: (torrent) => (
        torrent.hardlinkCrossScope ? (
          <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
            {translateHardlinkScope(torrent.hardlinkCrossScope)}
          </span>
        ) : null
      ),
    },
    {
      key: "status",
      header: t("preferences.workflowPreview.status"),
      align: "center",
      triggerFields: ["IS_UNREGISTERED"],
      render: (torrent) => (
        torrent.isUnregistered ? (
          <span className="text-xs px-1.5 py-0.5 rounded bg-destructive/10 text-destructive">
            {t("preferences.workflowPreview.unregistered")}
          </span>
        ) : null
      ),
    },
  ]
}

function revealSwitchError(message: HTMLParagraphElement | null) {
  message?.scrollIntoView({ block: "nearest" })
}

export function WorkflowPreviewDialog({
  onOpenChange,
  title,
  description,
  preview: confirmation,
  condition,
  onConfirm,
  confirmLabel,
  withoutPreview,
  isConfirming,
  destructive = true,
  showPreviewViewToggle = false,
  showScore = false,
  dryRun = false,
  onDryRunChange,
  instancePicker,
  tagCheck,
}: WorkflowPreviewDialogProps) {
  const { t, i18n } = useTranslation(["instances", "automations"])
  const { t: tTorrents } = useTranslation("torrents")
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: trackerIcons } = useTrackerIcons()
  const incognito = useIncognito()
  const returnFocus = useReturnFocus()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const focusCancel = (event: Event) => {
    event.preventDefault()
    returnFocus.remember()
    cancelRef.current?.focus()
  }
  const { result: preview, view: previewView, switching, switchError, loading: isInitialLoading, error: previewError } = confirmation
  const rowCount = preview ? previewRowCount(preview) : 0
  const hasMore = !!preview && preview.examples.length < rowCount
  const showDeleteWhen = !!preview?.waitingCount
  const showScoreColumn = showScore && !!preview?.examples.some(t => t.score !== undefined && t.score !== null)
  const dynamicColumns = useMemo(
    () => createDynamicColumns(
      t,
      (value: string) => getStateLabel(value, tTorrents),
      (value: string) => i18n.t([`queryBuilder.hardlinkScopes.${value}`, "common:status.unknown"], { ns: "automations" })
    ),
    [i18n, t, tTorrents]
  )

  const visibleDynamicColumns = useMemo(() => {
    const fields = extractConditionFields(condition)
    return dynamicColumns.filter(col =>
      col.triggerFields.some(f => fields.has(f))
    )
  }, [condition, dynamicColumns])

  const confirmVariant = destructive ? "destructive" : "default"

  const dryRunToggle = onDryRunChange && <DryRunToggle checked={dryRun} onCheckedChange={onDryRunChange} />
  const risks = tagCheck?.data?.tagRemovalRiskOn
  const pinnedContent = (instancePicker || showPreviewViewToggle) ? (
    <div className="max-h-[25dvh] space-y-3 overflow-y-auto">
      {instancePicker}
      {tagCheck?.isError ? <SectionError queries={[tagCheck]} /> : tagCheck?.isFetching ? <Skeleton className="h-6" /> : risks?.length ? (
        <Alert variant="warning">
          <AlertDescription className="wrap-anywhere">
            {t("preferences.workflowDialog.instanceCondition.tagRemoval", { names: new Intl.ListFormat(i18n.language).format(risks.map(risk => risk.instanceName)) })}
          </AlertDescription>
        </Alert>
      ) : null}
      {showPreviewViewToggle && (
        <div className="space-y-2">
          <Tabs
            value={previewView}
            onValueChange={(v) => confirmation.changeView(v as PreviewView)}
            className="w-full"
          >
            <TabsList className="grid h-auto min-h-9 w-full grid-cols-2">
              <TabsTrigger value="needed" disabled={switching} className="whitespace-normal leading-tight">
                {t("preferences.workflowPreview.neededToReachTarget")}
              </TabsTrigger>
              <TabsTrigger value="eligible" disabled={switching} className="whitespace-normal leading-tight">
                {t("preferences.workflowPreview.allEligible")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {switchError && (
            <p ref={revealSwitchError} role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
              <span className="font-medium">
                {previewView === "needed" ? t("preferences.workflowPreview.allEligible") : t("preferences.workflowPreview.neededToReachTarget")}
              </span>
              {" — "}{switchError}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {previewView === "needed" ? t("preferences.workflowPreview.neededDescription") : t("preferences.workflowPreview.eligibleDescription")}
          </p>
        </div>
      )}
    </div>
  ) : undefined

  return (
    <ResponsiveDialog
      kind="quick"
      role="alertdialog"
      size="xl"
      bodyScroll="none"
      open={Boolean(preview || isInitialLoading || previewError)}
      onOpenChange={onOpenChange}
      dismissible={!isConfirming}
      onOpenAutoFocus={focusCancel}
      onCloseAutoFocus={returnFocus.restore}
      title={title}
      description={(
        <div className="max-h-[20dvh] space-y-2 overflow-y-auto">
          {previewError ? (
            <>
              <p className="text-destructive font-medium">{t("preferences.workflowPreview.previewFailed", { error: previewError })}</p>
              <p className="text-muted-foreground text-sm">{withoutPreview.hint}</p>
            </>
          ) : isInitialLoading ? (
            <>
              <span className="sr-only">{t("preferences.workflowPreview.loadingPreview")}</span>
              <Skeleton className="h-4 w-72 max-w-full" />
              <p className="text-muted-foreground text-sm">{withoutPreview.hint}</p>
            </>
          ) : description}
        </div>
      )}
      pinned={pinnedContent}
      footer={(
        <DialogActions
          secondary={dryRunToggle || rowCount > 0 ? (
            <>
              {dryRunToggle && <div className="flex items-center pe-2">{dryRunToggle}</div>}
              {rowCount > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={confirmation.exportCsv}
                  disabled={switching}
                  pending={confirmation.exporting}
                >
                  <Download />
                  {t("preferences.workflowPreview.exportCSV")}
                </Button>
              )}
            </>
          ) : undefined}
        >
          <Button ref={cancelRef} type="button" variant="outline" disabled={isConfirming} onClick={() => onOpenChange(false)}>
            {t("preferences.workflowPreview.cancel")}
          </Button>
          <Button type="button" onClick={onConfirm} disabled={tagCheck && (!tagCheck.isSuccess || tagCheck.isFetching)} pending={isConfirming} variant={confirmVariant} className="min-w-0">
            <StableText reserve={[withoutPreview.label, confirmLabel]} className="min-w-0 items-center whitespace-normal leading-tight [overflow-wrap:anywhere]">
              {isInitialLoading ? withoutPreview.label : confirmLabel}
            </StableText>
          </Button>
        </DialogActions>
      )}
    >
      <div className="flex h-[85dvh] min-h-0 flex-col">
        {preview?.skipped && (
          <p className="shrink-0 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
            {getRuleSkipReason(preview.skipped, t)}
          </p>
        )}

        {isInitialLoading && (
          <TablePlaceholder rows={10} columns={5} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border *:flex-1" />
        )}

        {preview && preview.examples.length > 0 && (
          <div key={previewView} aria-busy={switching || undefined} className={cn("flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border transition-opacity", switching && "opacity-60")}>
            <Table stickyHeader containerClassName="min-h-0 flex-1">
              <TableHeader className="bg-muted">
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("preferences.workflowPreview.tracker")}</TableHead>
                  <TableHead>{t("preferences.workflowPreview.name")}</TableHead>
                  <TableHead className="text-right">{t("preferences.workflowPreview.size")}</TableHead>
                  <TableHead className="text-right">{t("preferences.workflowPreview.ratio")}</TableHead>
                  <TableHead className="text-right">{t("preferences.workflowPreview.seedTime")}</TableHead>
                  {showDeleteWhen && <TableHead>{t("preferences.workflowPreview.deletes")}</TableHead>}
                  {showScoreColumn && <TableHead className="text-right">{t("preferences.workflowPreview.score")}</TableHead>}
                  {visibleDynamicColumns.map(col => (
                    <TableHead
                      key={col.key}
                      className={col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"}
                    >
                      {col.header}
                    </TableHead>
                  ))}
                  <TableHead>{t("preferences.workflowPreview.category")}</TableHead>
                  <TableHead>{t("preferences.workflowPreview.path")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.examples.map((torrent, index) => {
                  const tracker = incognito.tracker(torrent.tracker)
                  const trackerCustom = incognito.on ? undefined : trackerCustomizations?.find(c =>
                    c.domains.some(d => d.toLowerCase() === torrent.tracker.toLowerCase())
                  )
                  return (
                    <TableRow key={`${torrent.hash}-${index}`} className="hover:bg-muted/30">
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <TrackerIconImage
                            tracker={tracker}
                            trackerIcons={trackerIcons}
                          />
                          <TruncatedText className="max-w-[100px]" tooltipContent={trackerCustom?.displayName ? tracker : undefined}>
                            {trackerCustom?.displayName ?? tracker}
                          </TruncatedText>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <div className="flex items-center gap-1.5">
                          <TruncatedText className="block flex-1 min-w-0">
                            {incognito.torrentName(torrent)}
                          </TruncatedText>
                          <DeleteFilesBadge filesKept={torrent.filesKept} />
                          {(torrent.isCrossSeed || torrent.isHardlinkCopy) && (
                            <span className={`shrink-0 text-10 px-1.5 py-0.5 rounded ${
                              torrent.isHardlinkCopy? "bg-chart-2/10": "bg-chart-4/10"
                            }`}>
                              {torrent.isHardlinkCopy ? t("preferences.workflowPreview.crossSeedHardlinked") : t("preferences.workflowPreview.crossSeedSameFiles")}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-muted-foreground">
                        {formatBytes(torrent.size)}
                      </TableCell>
                      <TableCell
                        className="text-right font-mono font-medium"
                        style={{ color: getRatioColor(torrent.ratio) }}
                      >
                        {torrent.ratio === -1 ? "∞" : torrent.ratio.toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-muted-foreground">
                        {formatDurationCompact(torrent.seedingTime)}
                      </TableCell>
                      {showDeleteWhen && <TableCell><DeleteWhenCell waitsUntil={torrent.waitsUntil} /></TableCell>}
                      {showScoreColumn && (
                        <TableCell className="text-right font-mono text-muted-foreground">
                          {torrent.score !== undefined && torrent.score !== null ? torrent.score.toFixed(2) : "-"}
                        </TableCell>
                      )}
                      {visibleDynamicColumns.map(col => (
                        <TableCell
                          key={col.key}
                          className={col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"}
                        >
                          {col.render(torrent)}
                        </TableCell>
                      ))}
                      <TableCell>
                        <TruncatedText className="block max-w-[80px] text-muted-foreground">
                          {incognito.category(torrent.category) || "-"}
                        </TruncatedText>
                      </TableCell>
                      <TableCell className="max-w-[200px]">
                        <PathCell path={torrent.contentPath} shownPath={torrent.contentPath ? incognito.savePath(torrent.contentPath) : undefined} />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            {hasMore && (
              <div className="flex shrink-0 items-center justify-between gap-3 p-2 text-xs text-muted-foreground border-t bg-muted/30">
                <span>{t("preferences.workflowPreview.andMoreTorrents", { count: rowCount - preview.examples.length })}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={confirmation.loadMore}
                  disabled={switching}
                  pending={confirmation.paging}
                >
                  {t("preferences.workflowPreview.loadMore")}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </ResponsiveDialog>
  )
}
