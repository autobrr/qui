/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LoadingNote } from "@/components/ui/loading-note"
import { Progress } from "@/components/ui/progress"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { api } from "@/lib/api"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { BELOW_LG_QUERY, useMediaQuery } from "@/hooks/useMediaQuery"
import { EmptyTile } from "@/components/kit/EmptyTile"
import { ListPlaceholder } from "@/components/kit/Placeholder"
import { useIncognito } from "@/lib/incognito"
import { patchCache, patchCaches, type Rollback } from "@/lib/optimistic"
import { formatBytes } from "@/lib/utils"
import type { TorrentCreationEngine, TorrentCreationOption, TorrentCreationPhase, TorrentCreationStatus, TorrentCreationTask, TorrentCreationWarning } from "@/types"
import { useMutation, useQueries, useQueryClient, type Query } from "@tanstack/react-query"
import { CheckCircle2, Clock, Download, Loader2, Trash2, XCircle } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface TorrentCreationTasksProps {
  instanceId: number
  onCreateTorrent: () => void
}

const ENGINES: readonly TorrentCreationEngine[] = ["mkbrr", "qbittorrent"]

const ACTIVE_STATUSES: readonly TorrentCreationStatus[] = ["Queued", "Running"]

const STATUS_COLORS: Record<TorrentCreationStatus, string> = {
  Queued: "bg-warning text-background p-1",
  Running: "bg-info text-background p-1",
  Finished: "bg-success text-background p-1",
  Failed: "bg-destructive text-background p-1",
}

const STATUS_ICONS: Record<TorrentCreationStatus, React.ReactNode> = {
  Queued: <Clock className="h-4 w-4" />,
  Running: <Loader2 className="h-4 w-4 animate-spin" />,
  Finished: <CheckCircle2 className="h-4 w-4" />,
  Failed: <XCircle className="h-4 w-4" />,
}

const STATUS_LABEL_KEYS: Record<TorrentCreationStatus, string> = {
  Queued: "creationTasks.statusLabels.Queued",
  Running: "creationTasks.statusLabels.Running",
  Finished: "creationTasks.statusLabels.Finished",
  Failed: "creationTasks.statusLabels.Failed",
}

const PHASE_LABEL_KEYS: Record<TorrentCreationPhase, string> = {
  scanning: "creationTasks.phases.scanning",
  matching: "creationTasks.phases.matching",
  planning: "creationTasks.phases.planning",
  hashing: "creationTasks.phases.hashing",
  finishing: "creationTasks.phases.finishing",
}

const ERROR_LABEL_KEYS: Record<NonNullable<TorrentCreationTask["errorCode"]>, string> = {
  artifactStorageFull: "creationTasks.errors.artifactStorageFull",
  artifactTaskTooLarge: "creationTasks.errors.artifactTaskTooLarge",
}

const SKIPPED_OPTION_KEYS: Record<TorrentCreationOption, string> = {
  includePatterns: "creatorDialog.includePatterns",
  excludePatterns: "creatorDialog.excludePatterns",
  entropy: "creatorDialog.entropy",
  nameOverride: "creatorDialog.nameOverride",
  noDate: "creatorDialog.noDate",
  noCreator: "creatorDialog.noCreator",
  maxPieceLength: "creatorDialog.maxPieceLength",
  trackerRules: "creationTasks.warnings.trackerRules",
}

const hasZone = (task: TorrentCreationTask) => task.timeAdded.endsWith("Z")
const addedAt = (task: TorrentCreationTask) => hasZone(task) ? Date.parse(task.timeAdded) : 0

function statusLabelKey(status: TorrentCreationStatus): string {
  return Object.hasOwn(STATUS_LABEL_KEYS, status) ? STATUS_LABEL_KEYS[status] : "common:status.unknown"
}

export function TorrentCreationTasks({ instanceId, onCreateTorrent }: TorrentCreationTasksProps) {
  const { t, i18n } = useTranslation("torrents")
  const queryClient = useQueryClient()
  const { formatDate } = useDateTimeFormatters()
  const compact = useMediaQuery(BELOW_LG_QUERY)
  const incognito = useIncognito()

  const tasksKey = ["torrent-creation-tasks", instanceId]
  const countKey = ["active-task-count", instanceId]
  const taskQueries = useQueries({
    queries: ENGINES.map((engine) => ({
      queryKey: [...tasksKey, engine],
      queryFn: () => api.getTorrentCreationTasks(instanceId, engine),
      refetchInterval: (query: Query<TorrentCreationTask[]>) =>
        query.state.data?.some((task) => ACTIVE_STATUSES.includes(task.status)) ? 2000 : 30000,
      refetchIntervalInBackground: true,
    })),
  })
  const tasks = taskQueries.flatMap(({ data }) => data ?? [])
    .sort((a, b) => addedAt(b) - addedAt(a))
  const error = taskQueries.find((query) => query.error)?.error

  const downloadMutation = useMutation({
    mutationFn: ({ taskID, artifact }: { taskID: string; artifact?: number }) => api.downloadTorrentFile(instanceId, taskID, artifact),
    onSuccess: () => {
      toast.success(t("creationTasks.toast.downloadStarted"))
    },
    onError: (error: Error) => {
      toast.error(error.message || t("creationTasks.toast.downloadFailed"))
    },
  })

  const deleteMutation = useMutation<unknown, Error, string, Rollback>({
    mutationFn: (taskID) => api.deleteTorrentCreationTask(instanceId, taskID),
    onMutate: async (taskID) => {
      const wasActive = tasks.some(task => task.taskID === taskID && ACTIVE_STATUSES.includes(task.status))
      const rollbackTasks = await patchCaches<TorrentCreationTask[]>(queryClient, tasksKey, current => current.filter(task => task.taskID !== taskID))
      const rollbackCount = wasActive ? await patchCache<number>(queryClient, countKey, count => Math.max(0, count - 1)) : () => {}
      return () => {
        rollbackTasks()
        rollbackCount()
      }
    },
    onError: (error, _taskID, rollback) => {
      rollback?.()
      toast.error(error.message || t("creationTasks.toast.taskDeleteFailed"))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tasksKey })
      void queryClient.invalidateQueries({ queryKey: countKey })
    },
  })

  const download = (taskID: string, label: string, artifact?: number) => {
    const pending = downloadMutation.isPending && downloadMutation.variables?.taskID === taskID && downloadMutation.variables?.artifact === artifact
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            onClick={() => downloadMutation.mutate({ taskID, artifact })}
            pending={pending}
            disabled={downloadMutation.isPending}
            aria-label={label}
          >
            <Download className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    )
  }

  const addedLabel = (task: TorrentCreationTask) =>
    task.timeAdded && !hasZone(task) ? task.timeAdded : formatDate(new Date(task.timeAdded))

  const sourceName = (task: TorrentCreationTask) => {
    const path = incognito.filePath(task.sourcePath)
    return path.split("/").pop() || path
  }

  const warningMessage = (warning: TorrentCreationWarning) => {
    switch (warning.code) {
      case "skippedOptions": {
        const labels = warning.options.map((option) => t(SKIPPED_OPTION_KEYS[option]))
        return t("creationTasks.warnings.skippedOptions", { options: new Intl.ListFormat(i18n.language).format(labels) })
      }
      case "renamedFile": return t("creationTasks.warnings.renamedFile")
      case "endpointChanged": return t("creationTasks.warnings.endpointChanged")
      case "saveFailed": return t("creationTasks.warnings.saveFailed", { number: warning.number })
      case "duplicateInfohash": return t("creationTasks.warnings.duplicateInfohash", { number: warning.number })
      case "addFailed": return t("creationTasks.warnings.addFailed", { number: warning.number })
    }
  }

  const taskDetails = (task: TorrentCreationTask) => (
    <>
      {task.engine && (
        <Badge variant="outline">
          {task.engine === "mkbrr" ? t("creationTasks.localEngine") : t("creationTasks.qbittorrentEngine")}
        </Badge>
      )}
      {task.warnings?.map((warning) => (
        <p key={`${warning.code}-${"number" in warning ? warning.number : ""}`} className="text-xs text-warning wrap-break-word">
          {warningMessage(warning)}
        </p>
      ))}
      {task.errorMessage && (
        <p className="text-xs text-destructive wrap-break-word">
          {task.errorCode && Object.hasOwn(ERROR_LABEL_KEYS, task.errorCode)
            ? t(ERROR_LABEL_KEYS[task.errorCode])
            : incognito.reason(task.errorMessage)}
        </p>
      )}
      {task.status === "Finished" && task.artifacts?.map((artifact) => {
        const number = artifact.index + 1
        const site = artifact.trackerHosts?.map(incognito.tracker).join(", ") || t("creatorDialog.noTrackers")
        return (
          <div key={artifact.index} className="flex items-center gap-2 text-xs">
            {download(task.taskID, t("creationTasks.downloadArtifact", { number, site }), artifact.index)}
            <div className="min-w-0 wrap-break-word">
              <div>{t("creationTasks.artifactDetails", { number, site, size: formatBytes(artifact.pieceSize) })}</div>
              {artifact.reused && <div className="text-muted-foreground">{t("creationTasks.reusedHashes")}</div>}
              {artifact.filePath && <div className="text-muted-foreground">{incognito.filePath(artifact.filePath)}</div>}
            </div>
          </div>
        )
      })}
    </>
  )

  const taskActions = (task: TorrentCreationTask) => (
    <div className="flex justify-end gap-2">
      {task.status === "Finished" && !task.artifacts?.length && download(task.taskID, t("creationTasks.downloadTorrent"))}
      {(task.engine !== "mkbrr" || !ACTIVE_STATUSES.includes(task.status)) && <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            onClick={() => deleteMutation.mutate(task.taskID)}
            aria-label={t("creationTasks.deleteTask")}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("creationTasks.deleteTask")}</TooltipContent>
      </Tooltip>}
    </div>
  )

  const taskProgress = ({ status, phase, progress }: TorrentCreationTask) => {
    if (status !== "Running" || (phase === undefined && progress === undefined)) return null
    const measured = phase === undefined || phase === "hashing"
    return (
      <div className="space-y-1.5">
        <Progress value={progress ?? 0} indeterminate={!measured} className="lg:w-32" />
        <div className="text-xs text-muted-foreground">
          {phase && t(PHASE_LABEL_KEYS[phase])} {measured && `${Math.round(progress ?? 0)}%`}
        </div>
      </div>
    )
  }

  const errorAlert = error && <Alert variant="destructive"><AlertDescription>{error.message}</AlertDescription></Alert>

  if (tasks.length === 0) {
    if (taskQueries.some((query) => query.isLoading)) {
      return (
        <div className="space-y-3">
          <LoadingNote role="status" className="block text-sm text-muted-foreground">{t("creationTasks.loading")}</LoadingNote>
          <ListPlaceholder />
        </div>
      )
    }
    return errorAlert ?? (
      <EmptyTile title={t("creationTasks.noTasks")} onAdd={onCreateTorrent} description={t("creationTasks.createTorrent")} />
    )
  }

  return (
    <div className="space-y-3">
      {errorAlert}
      {compact ? <div className="space-y-3">
        {tasks.map((task) => (
          <div
            key={task.taskID}
            className="border rounded-lg p-4 space-y-3 bg-card"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0 space-y-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="font-medium text-sm break-words">
                      {sourceName(task)}
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>{incognito.filePath(task.sourcePath)}</TooltipContent>
                </Tooltip>
                <div className="flex flex-wrap gap-2 items-center">
                  <Badge variant="outline" className={STATUS_COLORS[task.status]}>
                    <span className="flex items-center gap-1">
                      {STATUS_ICONS[task.status]}
                      {t(statusLabelKey(task.status))}
                    </span>
                  </Badge>
                  {task.private && (
                    <Badge variant="outline">
                      {t("creationTasks.private")}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            {taskProgress(task)}

            {taskDetails(task)}

            <div className="flex items-center justify-between gap-3 pt-2 border-t">
              <div className="text-xs text-muted-foreground">
                {addedLabel(task)}
              </div>
              {taskActions(task)}
            </div>
          </div>
        ))}
      </div> : <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("creationTasks.tableHeaders.source")}</TableHead>
            <TableHead>{t("creationTasks.tableHeaders.status")}</TableHead>
            <TableHead>{t("creationTasks.tableHeaders.progress")}</TableHead>
            <TableHead>{t("creationTasks.tableHeaders.added")}</TableHead>
            <TableHead className="text-right">{t("creationTasks.tableHeaders.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((task) => (
            <TableRow key={task.taskID}>
              <TableCell>
                <div className="space-y-1">
                  <TruncatedText className="block font-medium max-w-sm lg:max-w-md xl:max-w-lg 2xl:max-w-lg" tooltipContent={incognito.filePath(task.sourcePath)}>
                    {sourceName(task)}
                  </TruncatedText>
                  {task.private && (
                    <Badge variant="outline">
                      {t("creationTasks.private")}
                    </Badge>
                  )}
                  {taskDetails(task)}
                </div>
              </TableCell>
              <TableCell>
                <Badge variant="outline" className={STATUS_COLORS[task.status]}>
                  <span className="flex items-center gap-1">
                    {STATUS_ICONS[task.status]}
                    {t(statusLabelKey(task.status))}
                  </span>
                </Badge>
              </TableCell>
              <TableCell>
                {taskProgress(task) ?? <span className="text-muted-foreground">—</span>}
              </TableCell>
              <TableCell>
                <div className="text-sm">
                  {addedLabel(task)}
                </div>
              </TableCell>
              <TableCell className="text-right">
                {taskActions(task)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>}
    </div>
  )
}
