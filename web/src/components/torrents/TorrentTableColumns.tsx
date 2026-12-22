/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge, badgeVariants } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip"
import type { IncognitoView } from "@/lib/incognito"
import { formatTimestamp as formatStoredTimestamp, isNeverCompletedTimestamp } from "@/lib/dateTimeUtils"
import { formatSpeedWithUnit, type SpeedUnit } from "@/lib/speedUnits"
import { formatReannounceIn, getStateLabel } from "@/lib/torrent-state-utils"
import {
  extractTrackerHost,
  resolveShownTracker,
  type TrackerCustomizationLookup
} from "@/lib/tracker-customizations"
import { getStatusBadgeProps, SELECT_COLUMN_WIDTH, TRACKER_HEALTH_DISPLAY, type TrackerHealth } from "@/lib/torrent-table/row-display"
import { resolveTrackerIconSrc } from "@/lib/tracker-icons"
import { cn, formatBytes, formatDuration, getRatioColor } from "@/lib/utils"
import type { CrossInstanceTorrent, Torrent } from "@/types"
import type { CellContext } from "@tanstack/react-table"
import type { TorrentCellRenderer, TorrentTableColumnDef, TorrentTableFeatures } from "./tanstackTableFeatures"
import { CellText } from "./table/CellText"
import { ScheduledDeleteMark } from "./ScheduledDeleteMark"
import { TrackerTooltipCell } from "./table/TrackerTooltipCell"
import {
  AlertCircle,
  ArrowDownAZ,
  ArrowDownZA,
  CheckCircle2,
  CheckIcon,
  Download,
  Globe,
  ListOrdered,
  MoveRight,
  PlayCircle,
  RotateCw,
  StopCircle,
  Upload,
  XCircle
} from "lucide-react"
import type { TFunction } from "i18next"
import { memo, useState, type ReactNode } from "react"

const ROW_CHECKBOX_CLASS =
  "peer border-input dark:bg-input/30 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary data-[state=checked]:border-primary hover:border-ring focus-visible:border-ring focus-visible:ring-ring/50 size-4 shrink-0 rounded-sm border shadow-xs outline-none focus-visible:ring-2 cursor-pointer flex items-center justify-center"

const DASH_CENTER_EL = <span className="text-sm text-muted-foreground text-center block">-</span>
const DASH_SPAN_EL = <span className="text-sm overflow-hidden whitespace-nowrap">-</span>
const ETA_INFINITY_EL = <span className="text-sm overflow-hidden whitespace-nowrap">∞</span>
const PROGRESS_COMPLETE_EL = (
  <div className="flex items-center gap-2">
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={100}
      data-state="complete"
      data-slot="progress"
      className="bg-muted relative h-2 w-20 overflow-hidden rounded-full"
    >
      <div
        data-slot="progress-indicator"
        className="bg-primary h-full w-full flex-1"
        style={{ transform: "translateX(-0%)" }}
      />
    </div>
    <span className="text-xs text-muted-foreground">100%</span>
  </div>
)

function torrentCell(render: TorrentCellRenderer): {
  cell: (ctx: CellContext<TorrentTableFeatures, Torrent, unknown>) => ReactNode
  renderTorrentCell: TorrentCellRenderer
} {
  return {
    cell: ({ row }) => render(row.original, row.id),
    renderTorrentCell: render,
  }
}

function formatEta(seconds: number): string {
  if (seconds === 8640000) return "∞"
  if (seconds < 0) return "-"

  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)

  if (hours > 24) {
    const days = Math.floor(hours / 24)
    return `${days}d ${hours % 24}h`
  }

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }

  if (minutes > 0) {
    return `${minutes}m ${secs}s`
  }

  return `${secs}s`
}

function calculateMinWidth(text: string, padding: number = 48): number {
  const charWidth = 7.5
  const extraPadding = 20
  return Math.max(60, Math.ceil(text.length * charWidth) + padding + extraPadding)
}

interface TrackerIconCellProps {
  title: string
  fallback: string
  src: string | null
}

const failedTrackerIconSrcs = new Set<string>()

// eslint-disable-next-line react-refresh/only-export-components
const TrackerIconCell = memo(({ title, fallback, src }: TrackerIconCellProps) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const canShowImage = Boolean(src) && failedSrc !== src && (src === null || !failedTrackerIconSrcs.has(src))

  return (
    <div className="flex h-full w-full items-center justify-center" role={title ? "img" : undefined} aria-label={title || undefined}>
      <div className="flex h-4 w-4 items-center justify-center rounded-sm border border-border/40 bg-muted text-10 font-medium uppercase leading-none">
        {canShowImage && src ? (
          <img
            src={src}
            alt=""
            className="h-full w-full rounded-xs object-cover"
            draggable={false}
            decoding="async"
            onError={() => {
              failedTrackerIconSrcs.add(src)
              setFailedSrc(src)
            }}
          />
        ) : (
          <span aria-hidden="true">{fallback}</span>
        )}
      </div>
    </div>
  )
})

TrackerIconCell.displayName = "TrackerIconCell"

const STATUS_SORT_ORDER: Record<string, number> = {
  downloading: 20,
  metaDL: 21,
  forcedDL: 22,
  allocating: 23,
  checkingDL: 24,
  queuedDL: 25,
  stalledDL: 30,
  uploading: 40,
  forcedUP: 41,
  stoppedDL: 42,
  stoppedUP: 43,
  queuedUP: 44,
  stalledUP: 45,
  pausedDL: 50,
  pausedUP: 51,
  checkingUP: 60,
  checkingResumeData: 61,
  moving: 70,
  error: 80,
  missingFiles: 81,
}

const getTrackerAwareStatusSortMeta = (torrent: Torrent, supportsTrackerHealth: boolean, t: TFunction) => {
  if (supportsTrackerHealth) {
    if (torrent.tracker_health === "unregistered") {
      return {
        priority: 0,
        statePriority: -1,
        label: t("tableColumns.unregistered"),
      }
    }
    if (torrent.tracker_health === "tracker_down") {
      return {
        priority: 1,
        statePriority: -1,
        label: t("tableColumns.trackerDown"),
      }
    }
    if (torrent.tracker_health === "tracker_error") {
      return {
        priority: 2,
        statePriority: -1,
        label: t("tableColumns.trackerError"),
      }
    }
  }

  const statePriority = STATUS_SORT_ORDER[torrent.state] ?? 1000

  return {
    priority: 10,
    statePriority,
    label: getStateLabel(torrent.state, t),
  }
}

const getStatusIcon = (state: string, trackerHealth?: TrackerHealth | null, supportsTrackerHealth: boolean = true) => {
  if (supportsTrackerHealth && trackerHealth) {
    return TRACKER_HEALTH_DISPLAY[trackerHealth].icon
  }

  switch (state) {
    case "downloading":
    case "metaDL":
    case "forcedDL":
    case "queuedDL":
    case "stalledDL":
    case "stalled_downloading":
      return Download
    case "uploading":
    case "forcedUP":
    case "queuedUP":
    case "stalledUP":
    case "stalled_uploading":
      return Upload
    case "pausedUP":
    case "stoppedUP":
      return CheckCircle2
    case "pausedDL":
    case "stopped":
    case "stoppedDL":
    case "inactive":
      return StopCircle
    case "checkingDL":
    case "checkingUP":
    case "checkingResumeData":
    case "checking":
      return RotateCw
    case "allocating":
    case "moving":
      return MoveRight
    case "error":
    case "missingFiles":
      return XCircle
    case "active":
    case "running":
      return PlayCircle
    case "stalled":
      return AlertCircle
    default:
      if (state.includes("complet")) {
        return CheckCircle2
      }
      return CheckCircle2
  }
}

const compareTrackerAwareStatus = (torrentA: Torrent, torrentB: Torrent, supportsTrackerHealth: boolean, t: TFunction): number => {
  const metaA = getTrackerAwareStatusSortMeta(torrentA, supportsTrackerHealth, t)
  const metaB = getTrackerAwareStatusSortMeta(torrentB, supportsTrackerHealth, t)

  if (metaA.priority !== metaB.priority) {
    return metaA.priority - metaB.priority
  }

  if (metaA.statePriority !== metaB.statePriority) {
    return metaA.statePriority - metaB.statePriority
  }

  const labelComparison = metaA.label.localeCompare(metaB.label, undefined, { sensitivity: "accent", numeric: false })
  if (labelComparison !== 0) {
    return labelComparison
  }

  const stateA = torrentA.state || ""
  const stateB = torrentB.state || ""

  const stateComparison = stateA.localeCompare(stateB, undefined, { sensitivity: "accent", numeric: false })
  if (stateComparison !== 0) {
    return stateComparison
  }

  const nameA = torrentA.name || ""
  const nameB = torrentB.name || ""

  return nameA.localeCompare(nameB, undefined, { sensitivity: "accent", numeric: false })
}

export type TableViewMode = "normal" | "dense" | "compact"

interface CreateColumnsParams {
  incognito: IncognitoView
  selection?: {
    onSelectAll: () => void
    isAllChecked: boolean
    isIndeterminate: boolean
    isSelected: (torrent: Torrent) => boolean
    onCheckboxPointerDown: (event: React.PointerEvent<HTMLElement>) => void
    onCheckboxChange: (torrent: Torrent, rowId: string, checked: boolean) => void
  }
  speedUnit?: SpeedUnit
  trackerIcons?: Record<string, string>
  formatTimestamp?: (timestamp: number) => string
  instanceMaxRatio?: number
  supportsTrackerHealth?: boolean
  showInstanceColumn?: boolean
  viewMode?: TableViewMode
  trackerCustomizationLookup?: TrackerCustomizationLookup
}

export const createColumns = ({
  incognito,
  selection,
  speedUnit = "bytes",
  trackerIcons,
  formatTimestamp = formatStoredTimestamp,
  instanceMaxRatio,
  supportsTrackerHealth = true,
  showInstanceColumn = false,
  viewMode = "normal",
  trackerCustomizationLookup,
}: CreateColumnsParams, t: TFunction): TorrentTableColumnDef[] => {
  const badgePadding = viewMode === "dense" ? "px-1.5 py-0" : ""
  const iconColumnWidth = 16 + 2 * (viewMode === "dense" ? 8 : 12)
  const instanceLabel = t("tableColumns.instance")
  const selectionLabel = t("tableColumns.selection")
  const selectAllRowsLabel = t("tableColumns.selectAllRows")
  const selectRowLabel = t("tableColumns.selectRow")
  const priorityLabel = t("tableColumns.priority")
  const statusIconLabel = t("tableColumns.statusIcon")
  const trackerIconLabel = t("tableColumns.trackerIcon")
  const helperTransferLabel = t("tableColumns.helperTransfer")
  const helperShareLabel = t("tableColumns.helperShare")
  const helperHint = t("tableColumns.helperHint")
  const statusBadgeCache = new Map<string, ReturnType<typeof getStatusBadgeProps> & {
    badgeElement: ReactNode
    iconElement: ReactNode
  }>()
  const getCachedStatusBadgeProps = (torrent: Pick<Torrent, "state" | "tracker_health">) => {
    const key = `${torrent.state}\0${torrent.tracker_health ?? ""}`
    let cached = statusBadgeCache.get(key)
    if (!cached) {
      const props = getStatusBadgeProps(torrent, supportsTrackerHealth, t)
      const badgeClassName = cn(badgeVariants({ variant: props.variant }), badgePadding, props.className)
      const StatusIcon = getStatusIcon(torrent.state, torrent.tracker_health ?? null, supportsTrackerHealth)
      cached = {
        ...props,
        badgeElement: (
          <span data-slot="badge" className={badgeClassName}>
            <span data-slot="badge-label">{props.label}</span>
          </span>
        ),
        iconElement: (
          <div
            className="flex h-full w-full items-center justify-center"
            role="img"
            aria-label={props.label}
          >
            <StatusIcon className={props.iconClass ? `h-4 w-4 ${props.iconClass}` : "h-4 w-4"} aria-hidden="true" />
          </div>
        ),
      }
      statusBadgeCache.set(key, cached)
    }
    return cached
  }
  const trackerFallbackCache = new Map<string, ReactNode>()
  const getTrackerFallbackElement = (host: string, fallback: string) => {
    const key = `${host}\0${fallback}`
    let cached = trackerFallbackCache.get(key)
    if (!cached) {
      cached = (
        <div className="flex h-full w-full items-center justify-center" role={host ? "img" : undefined} aria-label={host || undefined}>
          <div className="flex h-4 w-4 items-center justify-center rounded-sm border border-border/40 bg-muted text-10 font-medium uppercase leading-none">
            <span aria-hidden="true">{fallback}</span>
          </div>
        </div>
      )
      if (trackerFallbackCache.size >= 512) {
        trackerFallbackCache.clear()
      }
      trackerFallbackCache.set(key, cached)
    }
    return cached
  }

  const instanceColumn: TorrentTableColumnDef = {
    id: "instance",
    accessorKey: "instanceName",
    header: instanceLabel,
    ...torrentCell((torrent) => {
      const instanceName = (torrent as CrossInstanceTorrent).instanceName ?? ""
      return (
        <div className="overflow-hidden whitespace-nowrap text-sm font-medium">
          <Badge variant="outline">
            {instanceName}
          </Badge>
        </div>
      )
    }),
    size: calculateMinWidth(instanceLabel),
  }

  return [
    ...(selection ? [{
      id: "select",
      header: () => (
        <div className="flex items-center justify-center p-1 -m-1">
          <Checkbox
            checked={selection.isIndeterminate ? "indeterminate" : selection.isAllChecked}
            onCheckedChange={() => selection.onSelectAll()}
            aria-label={selectAllRowsLabel}
            className="hover:border-ring cursor-pointer transition-colors"
          />
        </div>
      ),
      ...torrentCell((torrent, rowId) => {
        const checked = selection.isSelected(torrent)
        return (
          <div className="flex items-center justify-center p-1 -m-1">
            <button
              type="button"
              role="checkbox"
              aria-checked={checked}
              aria-label={selectRowLabel}
              data-state={checked ? "checked" : "unchecked"}
              data-slot="checkbox"
              className={ROW_CHECKBOX_CLASS}
              onPointerDown={selection.onCheckboxPointerDown}
              onClick={(e) => {
                e.stopPropagation()
                selection.onCheckboxChange(torrent, rowId, !checked)
              }}
            >
              {checked ? <CheckIcon className="size-3.5" aria-hidden="true" /> : null}
            </button>
          </div>
        )
      }),
      size: SELECT_COLUMN_WIDTH,
      enableResizing: false,
      meta: {
        headerString: selectionLabel,
      },
    }] : []),
    {
      accessorKey: "priority",
      header: () => (
        <Tooltip>
          <TooltipTrigger asChild openOnTap>
            <div className="flex items-center justify-center">
              <ListOrdered className="h-4 w-4" />
            </div>
          </TooltipTrigger>
          <TooltipContent>{priorityLabel}</TooltipContent>
        </Tooltip>
      ),
      meta: {
        headerString: priorityLabel,
      },
      ...torrentCell((torrent) => {
        const priority = torrent.priority
        const state = torrent.state
        const isQueued = state === "queuedDL" || state === "queuedUP"

        if (priority === 0 && !isQueued) {
          return DASH_CENTER_EL
        }

        if (isQueued) {
          const queueType = state === "queuedDL" ? "DL" : "UP"
          const badgeVariant = state === "queuedDL" ? "secondary" : "outline"
          return (
            <div className="flex items-center justify-center gap-1">
              <Badge variant={badgeVariant} className="px-1 py-0">
                Q{priority || "?"}
              </Badge>
              <span className="text-xs text-muted-foreground">{queueType}</span>
            </div>
          )
        }

        return <span className="text-sm font-medium text-center block">{priority}</span>
      }),
      size: 65,
    },
    {
      accessorKey: "name",
      header: t("tableColumns.name"),
      ...torrentCell((torrent, _rowId, rowTorrent = torrent) => {
        const displayName = incognito.torrentName(torrent)
        const helper = torrent.qui_helper
        return (
          <div className="flex min-w-0 items-center text-sm">
            {helper && (
              <Tooltip>
                <TooltipTrigger asChild openOnTap="only">
                  <Badge variant="outline" className={cn("mr-1.5 shrink-0", badgePadding)}>
                    {helper === "share" ? helperShareLabel : helperTransferLabel}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>{helperHint}</TooltipContent>
              </Tooltip>
            )}
            <ScheduledDeleteMark torrent={rowTorrent} className="mr-1.5" />
            <CellText>{displayName}</CellText>
          </div>
        )
      }),
      size: 200,
    },
    ...(showInstanceColumn ? [instanceColumn] : []),
    {
      accessorKey: "size",
      header: t("tableColumns.size"),
      ...torrentCell((torrent) => <span className="text-sm overflow-hidden whitespace-nowrap">{formatBytes(torrent.size)}</span>),
      size: 85,
    },
    {
      accessorKey: "total_size",
      header: t("tableColumns.totalSize"),
      ...torrentCell((torrent) => <span className="text-sm overflow-hidden whitespace-nowrap">{formatBytes(torrent.total_size)}</span>),
      size: 115,
    },
    {
      accessorKey: "progress",
      header: t("tableColumns.progress"),
      ...torrentCell((torrent) => {
        if (torrent.progress >= 1) {
          return PROGRESS_COMPLETE_EL
        }
        const pct = torrent.progress * 100
        return (
          <div className="flex items-center gap-2">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              data-state="loading"
              data-slot="progress"
              className="bg-muted relative h-2 w-20 overflow-hidden rounded-full"
            >
              <div
                data-slot="progress-indicator"
                className="bg-primary h-full w-full flex-1"
                style={{ transform: `translateX(-${100 - pct}%)` }}
              />
            </div>
            <span className="text-xs text-muted-foreground">
              {torrent.progress >= 0.99 ? (
                (Math.floor(torrent.progress * 1000) / 10).toFixed(1)
              ) : (
                Math.round(pct)
              )}%
            </span>
          </div>
        )
      }),
      size: 120,
    },
    {
      id: "status_icon",
      accessorFn: (torrent) => torrent.state,
      header: () => (
        <Tooltip>
          <TooltipTrigger asChild openOnTap>
            <div className="flex h-full w-full items-center justify-center text-muted-foreground" aria-label={statusIconLabel}>
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
            </div>
          </TooltipTrigger>
          <TooltipContent>{statusIconLabel}</TooltipContent>
        </Tooltip>
      ),
      meta: {
        headerString: statusIconLabel,
      },
      sortFn: (rowA, rowB) => compareTrackerAwareStatus(rowA.original, rowB.original, supportsTrackerHealth, t),
      ...torrentCell((torrent) => getCachedStatusBadgeProps(torrent).iconElement),
      size: iconColumnWidth,
      minSize: iconColumnWidth,
      maxSize: iconColumnWidth,
      enableResizing: false,
      enableSorting: true,
    },
    {
      accessorKey: "state",
      header: t("tableColumns.status"),
      sortFn: (rowA, rowB) => compareTrackerAwareStatus(rowA.original, rowB.original, supportsTrackerHealth, t),
      ...torrentCell((torrent) => {
        const state = torrent.state
        const priority = torrent.priority
        const isQueued = state === "queuedDL" || state === "queuedUP"
        const { badgeElement } = getCachedStatusBadgeProps(torrent)

        if (isQueued && priority > 0) {
          return (
            <div className="flex items-center gap-1">
              {badgeElement}
              <span className="text-xs text-muted-foreground">#{priority}</span>
            </div>
          )
        }

        return badgeElement
      }),
      size: 130,
    },
    {
      accessorKey: "num_seeds",
      header: t("tableColumns.seeds"),
      ...torrentCell((torrent) => {
        const connected = torrent.num_seeds >= 0 ? torrent.num_seeds : 0
        const total = torrent.num_complete >= 0 ? torrent.num_complete : 0
        if (total < 0 && connected < 0) return <span className="text-sm overflow-hidden whitespace-nowrap">-</span>
        return (
          <span className="text-sm overflow-hidden whitespace-nowrap">
            {connected} ({total})
          </span>
        )
      }),
      size: 85,
    },
    {
      accessorKey: "num_leechs",
      header: t("tableColumns.peers"),
      ...torrentCell((torrent) => {
        const connected = torrent.num_leechs >= 0 ? torrent.num_leechs : 0
        const total = torrent.num_incomplete >= 0 ? torrent.num_incomplete : 0
        if (total < 0 && connected < 0) return <span className="text-sm overflow-hidden whitespace-nowrap">-</span>
        return (
          <span className="text-sm overflow-hidden whitespace-nowrap">
            {connected} ({total})
          </span>
        )
      }),
      size: 85,
    },
    {
      accessorKey: "dlspeed",
      header: t("tableColumns.downSpeed"),
      ...torrentCell((torrent) => {
        const speed = torrent.dlspeed
        return speed === 0 ? DASH_SPAN_EL : <span className="text-sm overflow-hidden whitespace-nowrap">{formatSpeedWithUnit(speed, speedUnit)}</span>
      }),
      size: calculateMinWidth("Down Speed"),
    },
    {
      accessorKey: "upspeed",
      header: t("tableColumns.upSpeed"),
      ...torrentCell((torrent) => {
        const speed = torrent.upspeed
        return speed === 0 ? DASH_SPAN_EL : <span className="text-sm overflow-hidden whitespace-nowrap">{formatSpeedWithUnit(speed, speedUnit)}</span>
      }),
      size: calculateMinWidth("Up Speed"),
    },
    {
      accessorKey: "eta",
      header: t("tableColumns.eta"),
      ...torrentCell((torrent) => {
        if (torrent.eta === 8640000) return ETA_INFINITY_EL
        if (torrent.eta < 0) return DASH_SPAN_EL
        return <span className="text-sm overflow-hidden whitespace-nowrap">{formatEta(torrent.eta)}</span>
      }),
      size: 80,
    },
    {
      accessorKey: "ratio",
      header: t("tableColumns.ratio"),
      ...torrentCell((torrent) => {
        const ratio = incognito.ratio(torrent)
        const displayRatio = ratio === -1 ? "∞" : ratio.toFixed(2)
        const colorVar = getRatioColor(ratio)

        return (
          <span
            className="text-sm font-medium overflow-hidden whitespace-nowrap"
            style={{ color: colorVar }}
          >
            {displayRatio}
          </span>
        )
      }),
      sortFn: (rowA, rowB) => {
        const ratioA = incognito.ratio(rowA.original)
        const ratioB = incognito.ratio(rowB.original)

        if (ratioA === -1 && ratioB === -1) return 0
        if (ratioA === -1) return 1
        if (ratioB === -1) return -1

        return ratioA - ratioB
      },
      size: 90,
    },
    {
      accessorKey: "popularity",
      header: t("tableColumns.popularity"),
      ...torrentCell((torrent) => {
        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">
            {torrent.popularity?.toFixed(2) ?? "—"}
          </div>
        )
      }),
      size: 120,
    },
    {
      accessorKey: "category",
      header: t("tableColumns.category"),
      ...torrentCell((torrent) => {
        const displayCategory = incognito.category(torrent.category)
        return <CellText className="text-sm">{displayCategory}</CellText>
      }),
      size: 150,
    },
    {
      accessorKey: "tags",
      header: t("tableColumns.tags"),
      ...torrentCell((torrent) => {
        const displayTags = incognito.tags(torrent.tags)
        return <CellText className="text-sm">{displayTags}</CellText>
      }),
      size: 200,
    },
    {
      accessorKey: "added_on",
      header: t("tableColumns.addedOn"),
      ...torrentCell((torrent) => {
        const addedOn = torrent.added_on
        if (!addedOn || addedOn === 0) {
          return "-"
        }

        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">{formatTimestamp(addedOn)}</div>
        )
      }),
      size: 200,
    },
    {
      accessorKey: "completion_on",
      header: t("tableColumns.completedOn"),
      ...torrentCell((torrent) => {
        const completionOn = torrent.completion_on
        if (isNeverCompletedTimestamp(completionOn)) {
          return "-"
        }

        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">{formatTimestamp(completionOn)}</div>
        )
      }),
      size: 200,
    },
    {
      id: "tracker_icon",
      header: ({ table }) => {
        const trackerColumn = table.getColumn("tracker")
        const sortState = trackerColumn?.getIsSorted()
        const Icon = sortState === "asc" ? ArrowDownAZ : sortState === "desc" ? ArrowDownZA : Globe

        return (
          <Tooltip>
            <TooltipTrigger asChild openOnTap>
              <div className="flex h-full w-full items-center justify-center text-muted-foreground" aria-label={trackerIconLabel}>
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
            </TooltipTrigger>
            <TooltipContent>{trackerIconLabel}</TooltipContent>
          </Tooltip>
        )
      },
      meta: {
        headerString: trackerIconLabel,
      },
      ...torrentCell((torrent) => {
        const shown = resolveShownTracker(torrent.tracker, trackerCustomizationLookup, incognito)
        const iconSrc = resolveTrackerIconSrc(trackerIcons, shown.primaryDomain || shown.host, shown.host)
        const fallback = shown.host ? shown.host.charAt(0).toUpperCase() : "#"

        if (!iconSrc || failedTrackerIconSrcs.has(iconSrc)) {
          return getTrackerFallbackElement(shown.host, fallback)
        }

        return (
          <TrackerIconCell
            title={shown.host}
            fallback={fallback}
            src={iconSrc}
          />
        )
      }),
      size: iconColumnWidth,
      minSize: iconColumnWidth,
      maxSize: iconColumnWidth,
      enableResizing: false,
      enableSorting: false,
    },
    {
      accessorKey: "tracker",
      header: t("tableColumns.trackerUrl"),
      accessorFn: trackerCustomizationLookup ? (torrent) => {
        const host = extractTrackerHost(torrent.tracker)
        if (!host || host === "unknown") {
          return undefined
        }
        return resolveShownTracker(torrent.tracker, trackerCustomizationLookup, incognito).displayName || undefined
      } : undefined,
      sortUndefined: "last",
      ...torrentCell((torrent) => {
        const displayInfo = resolveShownTracker(torrent.tracker, trackerCustomizationLookup, incognito)
        const { host } = displayInfo
        const tracker = incognito.tracker(torrent.tracker)

        const tooltipParts: string[] = []
        if (displayInfo.isCustomized) {
          tooltipParts.push(`Name: ${displayInfo.displayName}`)
          tooltipParts.push(`Host: ${host}`)
        }
        if (tracker && tracker !== host) {
          tooltipParts.push(`URL: ${tracker}`)
        }
        const tooltipText = tooltipParts.length > 0 ? tooltipParts.join("\n") : (tracker || "")

        return (
          <TrackerTooltipCell displayName={displayInfo.displayName} tooltipText={tooltipText} />
        )
      }),
      size: 150,
    },
    {
      accessorKey: "dl_limit",
      header: t("tableColumns.downLimit"),
      ...torrentCell((torrent) => {
        const downLimit = torrent.dl_limit
        const displayDownLimit = downLimit === 0 ? "∞" : formatSpeedWithUnit(downLimit, speedUnit)

        return (
          <span
            className="text-sm font-medium overflow-hidden whitespace-nowrap"
          >
            {displayDownLimit}
          </span>
        )
      }),
      size: calculateMinWidth("Down Limit", 30),
    },
    {
      accessorKey: "up_limit",
      header: t("tableColumns.upLimit"),
      ...torrentCell((torrent) => {
        const upLimit = torrent.up_limit
        const displayUpLimit = upLimit === 0 ? "∞" : formatSpeedWithUnit(upLimit, speedUnit)

        return (
          <span
            className="text-sm font-medium overflow-hidden whitespace-nowrap"
          >
            {displayUpLimit}
          </span>
        )
      }),
      size: calculateMinWidth("Up Limit", 30),
    },
    {
      accessorKey: "downloaded",
      header: t("tableColumns.downloaded"),
      ...torrentCell((torrent) => {
        const downloaded = torrent.downloaded
        return <span className="text-sm overflow-hidden whitespace-nowrap">{downloaded === 0 ? "-" : formatBytes(downloaded)}</span>
      }),
      size: calculateMinWidth("Downloaded"),
    },
    {
      accessorKey: "uploaded",
      header: t("tableColumns.uploaded"),
      ...torrentCell((torrent) => {
        const uploaded = torrent.uploaded
        return <span className="text-sm overflow-hidden whitespace-nowrap">{uploaded === 0 ? "-" : formatBytes(uploaded)}</span>
      }),
      size: calculateMinWidth("Uploaded"),
    },
    {
      accessorKey: "downloaded_session",
      header: t("tableColumns.downloadedSession"),
      ...torrentCell((torrent) => {
        const sessionDownloaded = torrent.downloaded_session
        return <span className="text-sm overflow-hidden whitespace-nowrap">{sessionDownloaded === 0 ? "-" : formatBytes(sessionDownloaded)}</span>
      }),
      size: calculateMinWidth("Session Downloaded"),
    },
    {
      accessorKey: "uploaded_session",
      header: t("tableColumns.uploadedSession"),
      ...torrentCell((torrent) => {
        const sessionUploaded = torrent.uploaded_session
        return <span className="text-sm overflow-hidden whitespace-nowrap">{sessionUploaded === 0 ? "-" : formatBytes(sessionUploaded)}</span>
      }),
      size: calculateMinWidth("Session Uploaded"),
    },
    {
      accessorKey: "amount_left",
      header: t("tableColumns.amountLeft"),
      ...torrentCell((torrent) => {
        const amountLeft = torrent.amount_left
        return <span className="text-sm overflow-hidden whitespace-nowrap">{amountLeft === 0 ? "-" : formatBytes(amountLeft)}</span>
      }),
      size: calculateMinWidth("Remaining"),
    },
    {
      accessorKey: "time_active",
      header: t("tableColumns.timeActive"),
      ...torrentCell((torrent) => {
        const timeActive = torrent.time_active
        return (
          <span className="text-sm overflow-hidden whitespace-nowrap">{formatDuration(timeActive)}</span>
        )
      }),
      size: 250,
    },
    {
      accessorKey: "seeding_time",
      header: t("tableColumns.seedingTime"),
      ...torrentCell((torrent) => {
        const timeSeeded = torrent.seeding_time
        return (
          <span className="text-sm overflow-hidden whitespace-nowrap">{formatDuration(timeSeeded)}</span>
        )
      }),
      size: 250,
    },
    {
      accessorKey: "save_path",
      header: t("tableColumns.savePath"),
      ...torrentCell((torrent) => {
        const displayPath = incognito.savePath(torrent.save_path)
        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">
            {displayPath}
          </div>
        )
      }),
      size: 250,
    },
    {
      accessorKey: "completed",
      header: t("tableColumns.completed"),
      ...torrentCell((torrent) => {
        const completed = torrent.completed
        return <span className="text-sm overflow-hidden whitespace-nowrap">{completed === 0 ? "-" : formatBytes(completed)}</span>
      }),
      size: calculateMinWidth("Completed"),
    },
    {
      accessorKey: "ratio_limit",
      header: t("tableColumns.ratioLimit"),
      ...torrentCell((torrent) => {
        const ratioLimit = torrent.ratio_limit
        const displayRatioLimit = ratioLimit === -2 ? (instanceMaxRatio === -1 ? "∞" : instanceMaxRatio?.toFixed(2) || "∞") :ratioLimit === -1 ? "∞" :ratioLimit.toFixed(2)

        return (
          <span
            className="text-sm font-medium overflow-hidden whitespace-nowrap"
          >
            {displayRatioLimit}
          </span>
        )
      }),
      size: calculateMinWidth("Ratio Limit", 24),
    },
    {
      accessorKey: "seen_complete",
      header: t("tableColumns.seenComplete"),
      ...torrentCell((torrent) => {
        const lastSeenComplete = torrent.seen_complete
        if (isNeverCompletedTimestamp(lastSeenComplete)) {
          return "-"
        }

        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">{formatTimestamp(lastSeenComplete)}</div>
        )
      }),
      size: 200,
    },
    {
      accessorKey: "last_activity",
      header: t("tableColumns.lastActivity"),
      ...torrentCell((torrent) => {
        const lastActivity = torrent.last_activity
        if (!lastActivity || lastActivity === 0) {
          return "-"
        }

        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">{formatTimestamp(lastActivity)}</div>
        )
      }),
      size: 200,
    },
    {
      accessorKey: "availability",
      header: t("tableColumns.availability"),
      ...torrentCell((torrent) => {
        const availability = torrent.availability
        return <span className="text-sm overflow-hidden whitespace-nowrap">{availability.toFixed(3)}</span>
      }),
      size: calculateMinWidth("Availability"),
    },
    {
      accessorKey: "infohash_v1",
      header: t("tableColumns.infohashV1"),
      ...torrentCell((torrent) => {
        const infoHash = incognito.hash(torrent.infohash_v1)
        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">
            {infoHash || "-"}
          </div>
        )
      }),
      size: 370,
    },
    {
      accessorKey: "infohash_v2",
      header: t("tableColumns.infohashV2"),
      ...torrentCell((torrent) => {
        const infoHash = incognito.hash(torrent.infohash_v2)
        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">
            {infoHash || "-"}
          </div>
        )
      }),
      size: 370,
    },
    {
      accessorKey: "reannounce",
      header: t("tableColumns.reannounce"),
      ...torrentCell((torrent) => {
        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">
            {formatReannounceIn(torrent.state, torrent.reannounce, t)}
          </div>
        )
      }),
      size: calculateMinWidth("Reannounce In"),
    },
    {
      accessorKey: "private",
      header: t("tableColumns.private"),
      ...torrentCell((torrent) => {
        return (
          <div className="overflow-hidden whitespace-nowrap text-sm">
            {torrent.private === undefined ? "—" : torrent.private ? t("tableColumns.yes") : t("tableColumns.no")}
          </div>
        )
      }),
      size: calculateMinWidth("Private"),
    },
  ]}
