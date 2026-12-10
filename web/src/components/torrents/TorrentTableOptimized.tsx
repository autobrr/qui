/*
 * Copyright (c) 2025, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useColumnDnd } from "@/hooks/torrent-table/useColumnDnd"
import { useCompactViewSort } from "@/hooks/torrent-table/useCompactViewSort"
import { useEffectiveServerState } from "@/hooks/torrent-table/useEffectiveServerState"
import { useTorrentSelectionContext, type ListFacts } from "@/contexts/TorrentSelectionContext"
import { useTorrentSelection } from "@/hooks/torrent-table/useTorrentSelection"
import { useTorrentSelectionDerivations } from "@/hooks/torrent-table/useTorrentSelectionDerivations"
import { isAllRowsLoaded } from "@/lib/torrent-selection"
import { useTorrentTableColumns } from "@/hooks/torrent-table/useTorrentTableColumns"
import { useTorrentTableFilterExpr } from "@/hooks/torrent-table/useTorrentTableFilterExpr"
import { useTorrentTableNotifications } from "@/hooks/torrent-table/useTorrentTableNotifications"
import { prefetchTorrentDetails } from "@/hooks/useTorrentDetailTab"
import { useTorrentTableHotkeys } from "@/hooks/torrent-table/useTorrentTableHotkeys"
import { useTrackerIconCache } from "@/hooks/torrent-table/useTrackerIconCache"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { usePersistedColumnFilters } from "@/hooks/usePersistedColumnFilters"
import { usePersistedColumnSizing } from "@/hooks/usePersistedColumnSizing"
import { usePersistedColumnSorting } from "@/hooks/usePersistedColumnSorting"
import { usePersistedColumnVisibility } from "@/hooks/usePersistedColumnVisibility"
import { usePersistedCompactViewState, type ViewMode } from "@/hooks/usePersistedCompactViewState"
import { useTorrentListEmptyMessage } from "@/hooks/useTorrentListEmptyMessage"
import { useTorrentListNarrowing } from "@/hooks/useTorrentListNarrowing"
import { useTorrentListController } from "@/hooks/useTorrentListController"
import { useStreamStatus } from "@/hooks/torrent-table/useStreamStatus"
import { useBusyTorrentKeys } from "@/hooks/usePendingTorrentEdits"
import { keepToastsAbove } from "@/lib/toast-clearance"
import { getTorrentTargetInstanceId } from "@/lib/torrent-action-targets"
import { GROUPED_SELECT_COLUMN_WIDTH } from "@/lib/torrent-table/row-display"
import { resolveTrackerHealthSupport } from "@/lib/tracker-health-support"
import { formatBytes, formatBytesOrFallback } from "@/lib/utils"
import { useTable } from "@tanstack/react-table"
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { InstancePreferencesDialog } from "../instances/preferences/InstancePreferencesDialog"
import { torrentTableFeatures, type TorrentRow, type TorrentTableColumnDef } from "./tanstackTableFeatures"
import { type TableViewMode } from "./TorrentTableColumns"
import { CopyGroupingNote } from "./CopyGroupingNote"
import { TorrentListEmptyState } from "./TorrentListEmptyState"
import { desktopListSort } from "./torrent-list-warm"
import { type TorrentSortOptionValue } from "./torrentSortOptions"

import { ColumnsMenuHeader } from "@/components/display-profiles/ColumnsMenuHeader"
import { DisplayProfileChip } from "@/components/display-profiles/DisplayProfileChip"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { ScrollToTopButton } from "@/components/ui/scroll-to-top-button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip"
import { useGlobalMaxRatio, useListenPort, useSubcategoriesEnabled } from "@/hooks/usePreferenceValues"
import { useInstances } from "@/hooks/useInstances"
import { api } from "@/lib/api"
import { recordColumnSetupInstance } from "@/lib/client-settings"
import { formatErrorMessage } from "@/lib/format-error-message"
import { useIncognito, useIncognitoMode } from "@/lib/incognito"
import { isAllInstancesScope } from "@/lib/instances"
import { resolveFooterSpeeds } from "@/lib/scoped-speeds"
import { formatSpeedWithUnit, useSpeedUnits } from "@/lib/speedUnits"
import { unitLabel } from "@/lib/unit-format"
import { useSpreadsheetDisguise } from "@/lib/spreadsheet-disguise"
import { buildTorrentFieldRequest, type TorrentFieldName, type TorrentFieldScope, type TorrentFieldSelection } from "@/lib/torrent-field-request"
import { cn } from "@/lib/utils"
import type {
  Category,
  CrossInstanceTorrent,
  Torrent,
  TorrentCounts,
  TorrentFilters
} from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  ArrowUpDown,
  Ban,
  BrickWallFire,
  ChevronDown,
  ChevronUp,
  Columns3,
  Maximize2,
  Minimize2,
  EthernetPort,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  LayoutGrid,
  Loader2,
  Rabbit,
  RefreshCcw,
  Rows3,
  Table as TableIcon,
  Turtle,
  X
} from "lucide-react"
import { AddTorrentDialog, type AddTorrentDropPayload } from "./AddTorrentDialog"
import { SelectAllHotkey } from "./SelectAllHotkey"
import { TorrentDropZone } from "./TorrentDropZone"
import { BusyMark } from "./table/BusyMark"
import { LoadingTorrents } from "./table/LoadingTorrents"
import { TableColumnHeader } from "./table/TableColumnHeader"
import { TorrentTableSkeleton } from "./table/TorrentTableSkeleton"
import { ColumnOrderMenu } from "./ColumnOrderMenu"
import { usePersistedStretchMode } from "@/hooks/usePersistedStretchMode"
import { useElementFitsWidth } from "@/hooks/useElementFitsWidth"
import { usePersistedGroupCopies } from "@/hooks/usePersistedGroupCopies"
import { useCopyGroupRows } from "@/hooks/useCopyGroupRows"
import { GroupCopiesToolbar } from "./table/GroupCopiesToolbar"
import { TorrentTableBody } from "./table/TorrentTableBody"
import type { CompactRowSharedProps, PreparedTableColumn, PreparedTableLayout, TorrentRowMenuProps } from "./table/TorrentTableRow"
import { centersSelectCheckbox } from "@/lib/torrent-table/row-display"
import type { TorrentCellRenderer } from "./tanstackTableFeatures"
import { useBulkActions } from "./bulk-actions/bulk-actions-context"
import { DEFAULT_COLUMN_ORDER, DEFAULT_COLUMN_VISIBILITY, DEFAULT_UNIFIED_COLUMN_ORDER } from "@/lib/torrent-table/default-columns"
import { themeArea } from "@/lib/theme-areas"

const DEFAULT_COLUMN_SIZING = {}
const NAME_COLUMN_MIN_WIDTH = 160
const SPREADSHEET_ROW_GUTTER_WIDTH = 44
const CELL_NORMAL = "flex items-center overflow-hidden min-w-0 px-3 py-2"
const CELL_NORMAL_CENTER = "flex items-center overflow-hidden min-w-0 justify-center px-3 py-2"
const CELL_DENSE = "flex items-center overflow-hidden min-w-0 px-2 py-0.5"
const CELL_DENSE_CENTER = "flex items-center overflow-hidden min-w-0 justify-center px-2 py-0.5"
const ICON_COLUMNS = new Set(["select", "status_icon", "tracker_icon"])

function columnDefId(col: TorrentTableColumnDef): string | null {
  if ("id" in col && col.id) return col.id
  if ("accessorKey" in col && typeof col.accessorKey === "string") return col.accessorKey
  return null
}

function toTableViewMode(mode: ViewMode): TableViewMode {
  if (mode === "dense" || mode === "compact") return mode
  return "normal"
}

interface ExternalIPAddressProps {
  address?: string | null
  incognitoMode: boolean
  label: string
}

const ExternalIPAddress = memo(
  ({ address, incognitoMode, label }: ExternalIPAddressProps) => {
    const { t } = useTranslation("torrents")

    if (!address) return null

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            variant="outline"
            className="gap-1 px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground"
            aria-label={`${t("statusBar.external")} ${label}`}
          >
            <EthernetPort className="h-3.5 w-3.5 text-muted-foreground" />
            <span>{label}</span>
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          <p className="font-mono text-xs">
            <span {...(incognitoMode && { style: { filter: "blur(4px)" } })}>{address}</span>
          </p>
        </TooltipContent>
      </Tooltip>
    )
  },
  (prev, next) =>
    prev.address === next.address &&
    prev.incognitoMode === next.incognitoMode &&
    prev.label === next.label
)

interface TorrentTableOptimizedProps {
  instanceId: number
  instanceIds?: number[]
  readOnly?: boolean
  filters: TorrentFilters
  selectedTorrent?: Torrent | null
  onTorrentSelect?: (torrent: Torrent | null) => void
  revealTorrent?: Torrent | null
  onRevealDone?: () => void
  addTorrentModalOpen?: boolean
  onAddTorrentModalChange?: (open: boolean) => void
  onFilteredDataUpdate?: (
    torrents: Torrent[],
    total: number,
    counts?: TorrentCounts,
    categories?: Record<string, Category>,
    tags?: string[],
    useSubcategories?: boolean,
    supportsTrackerHealth?: boolean
  ) => void
  onFilterChange?: (filters: TorrentFilters) => void
  canCrossSeedSearch?: boolean
  onCrossSeedSearch?: (torrent: Torrent) => void
  isCrossSeedSearching?: boolean
  onManualCrossSeed?: (torrent: Torrent) => void
}

export const TorrentTableOptimized = memo(function TorrentTableOptimized({
  instanceId,
  instanceIds,
  readOnly = false,
  filters,
  selectedTorrent,
  onTorrentSelect,
  revealTorrent,
  onRevealDone,
  addTorrentModalOpen,
  onAddTorrentModalChange,
  onFilteredDataUpdate,
  onFilterChange,
  canCrossSeedSearch,
  onCrossSeedSearch,
  isCrossSeedSearching,
  onManualCrossSeed,
}: TorrentTableOptimizedProps) {
  const isReadOnly = readOnly
  const isUnifiedView = isAllInstancesScope(instanceId)
  const [sorting, setSorting] = usePersistedColumnSorting([], instanceId)
  const [dropPayload, setDropPayload] = useState<AddTorrentDropPayload | null>(null)

  const [preferencesOpen, setPreferencesOpen] = useState(false)

  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const incognito = useIncognito()
  const { t } = useTranslation("torrents")
  const [statusBarContainer, setStatusBarContainer] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setStatusBarContainer(document.getElementById("qui-status-bar-container"))
  }, [])
  const [speedUnit, setSpeedUnit] = useSpeedUnits()
  const { formatTimestamp } = useDateTimeFormatters()
  const instanceMaxRatio = useGlobalMaxRatio(instanceId)
  const listenPort = useListenPort(instanceId)
  const { instances } = useInstances()
  const instance = useMemo(() => instances?.find(i => i.id === instanceId), [instances, instanceId])
  useEffect(() => recordColumnSetupInstance(instanceId), [instanceId])

  const { viewMode: desktopViewMode, cycleViewMode } = usePersistedCompactViewState("desktop")

  const showRowGutter = useSpreadsheetDisguise() && desktopViewMode !== "compact"

  const { trackerIcons, trackerCustomizationLookup } = useTrackerIconCache()

  const [columnVisibility, setColumnVisibility] = usePersistedColumnVisibility(DEFAULT_COLUMN_VISIBILITY, instanceId)
  const [stretchNameColumn, toggleStretchNameColumn] = usePersistedStretchMode(instanceId)
  const leafColumnIdsRef = useRef<() => string[]>(() => [])
  const getLeafColumnIds = useCallback(() => leafColumnIdsRef.current(), [])
  const { columnOrder, setColumnOrder, sensors, onDragEnd } = useColumnDnd({
    instanceId,
    defaultColumnOrder: isUnifiedView ? DEFAULT_UNIFIED_COLUMN_ORDER : DEFAULT_COLUMN_ORDER,
    getLeafColumnIds,
  })
  const [columnSizing, setColumnSizing] = usePersistedColumnSizing(DEFAULT_COLUMN_SIZING, instanceId)
  const [columnFilters, setColumnFilters] = usePersistedColumnFilters(instanceId)

  const { pick: pickBulkAction, warm: warmBulkAction, canRun: canRunBulkAction } = useBulkActions()

  const navigate = useNavigate()

  const { effectiveSearch, columnFiltersExpr } = useTorrentTableFilterExpr({ filters, columnFilters })

  const { sort: activeSortField, order: activeSortOrder } = desktopListSort(sorting)
  const isAllInstancesView = instanceId <= 0

  const [groupCopiesSetting, toggleGroupCopies] = usePersistedGroupCopies()

  const {
    torrents,
    totalCount,
    stats,
    counts,
    categories,
    tags,
    trackerHealthSupported,
    serverState,
    capabilities,
    useSubcategories: subcategoriesFromData,
    isLoading,
    showsPreviousScope,
    isSwitching,
    isCachedData,
    isStaleData,
    isLoadingMore,
    hasLoadedAll,
    loadedRows,
    hasMoreRows,
    reportNearEnd,
    listKey,
    streamConnected,
    streamMeta,
    isStreaming,
    streamError,
    streamRetrying,
    streamNextRetryAt,
    streamRetryAttempt,
    isCrossSeedFiltering,
    isCrossInstanceEndpoint,
    visibleRows,
    groupExpansion,
    toggleGroup,
    copyGroupsReady,
  } = useTorrentListController({
    instanceId,
    instanceIds,
    filters,
    columnFiltersExpr,
    search: effectiveSearch,
    sort: activeSortField,
    order: activeSortOrder,
    groupCopies: groupCopiesSetting,
  })

  const hasTorrentRows = torrents.length > 0
  const busyKeys = useBusyTorrentKeys()

  const streamStatus = useStreamStatus({
    isCrossSeedFiltering,
    isStreaming,
    streamConnected,
    streamError,
    streamRetrying,
    streamNextRetryAt,
    streamRetryAttempt,
    streamMeta,
    hasRows: hasTorrentRows,
  })

  const streamToneStyles = useMemo(() => {
    switch (streamStatus.tone) {
      case "success":
        return { dotClass: "bg-success shadow-[0_0_0_2px] shadow-success/25", textClass: "text-success" }
      case "error":
        return { dotClass: "bg-destructive shadow-[0_0_0_2px] shadow-destructive/20", textClass: "text-destructive" }
      case "warning":
        return { dotClass: "bg-warning shadow-[0_0_0_2px] shadow-warning/25", textClass: "text-warning" }
      default:
        return { dotClass: "bg-muted-foreground/60", textClass: "text-muted-foreground" }
    }
  }, [streamStatus.tone])
  const hasStreamStatusLabel = streamStatus.label.length > 0
  const hasStreamStatusDetails =
    hasStreamStatusLabel || Boolean(streamStatus.message) || Boolean(streamStatus.secondary)

  const supportsTrackerHealth = resolveTrackerHealthSupport({
    isUnifiedView: isAllInstancesView,
    capabilitySupport: capabilities?.supportsTrackerHealth,
    responseSupport: trackerHealthSupported,
  })
  const instanceSubcategoriesEnabled = useSubcategoriesEnabled(instanceId, capabilities, subcategoriesFromData)
  const allowSubcategories = isAllInstancesView? Boolean(subcategoriesFromData): instanceSubcategoriesEnabled

  const narrowing = useTorrentListNarrowing(instanceId)
  const emptyStateMessage = useTorrentListEmptyMessage(narrowing.active)

  const sortedTorrents = torrents
  const sortedColumnId = sorting[0]?.id ?? "added_on"

  const effectiveServerState = useEffectiveServerState({ instanceId, serverState })

  const footerSpeeds = useMemo(
    () => resolveFooterSpeeds(isAllInstancesView, stats, effectiveServerState),
    [isAllInstancesView, stats, effectiveServerState]
  )

  const {
    isAllSelected,
    selectedKeys,
    excludedFromSelectAll,
    rangeRun,
    hasSelection,
    lastSelectedIndexRef,
    getSelectionIdentity,
    isTorrentSelected,
    handleSelectAll,
    selectAll,
    selectOnly,
    extendRange,
    clearSelection,
    tickRows,
    isSelectAllChecked,
    isSelectAllIndeterminate,
    handleCheckboxPointerDown,
    handleCheckboxChange,
  } = useTorrentSelection({
    visibleTorrents: visibleRows,
    groupExpansion,
    groupedRows: copyGroupsReady === true,
    isReadOnly: isReadOnly || showsPreviousScope,
    isCrossInstanceEndpoint,
    instanceId,
    getVisibleRows: () => table.getRowModel().rows,
  })

  const { selection, publishSummary } = useTorrentSelectionContext()
  const { hasGroups, describeRow: describeCopyGroupRow } = useCopyGroupRows({ rows: torrents, expansion: groupExpansion, selection, getSelectionIdentity })

  const { columns, torrentIdentityCounts } = useTorrentTableColumns({
    handleSelectAll,
    isSelectAllChecked,
    isSelectAllIndeterminate,
    isTorrentSelected,
    handleCheckboxPointerDown,
    handleCheckboxChange,
    incognito,
    speedUnit,
    trackerIcons,
    formatTimestamp,
    instanceMaxRatio,
    supportsTrackerHealth,
    isUnifiedView,
    isCrossInstanceEndpoint,
    desktopViewMode,
    trackerCustomizationLookup,
    isReadOnly,
    t,
    sortedTorrents,
  })

  const fixedColsWidth = useMemo(() => {
    return columns.reduce((sum, col) => {
      const id = columnDefId(col)
      if (!id || id === "name" || columnVisibility[id] === false) return sum
      return sum + (columnSizing[id] ?? col.size ?? 0)
    }, 0)
  }, [columns, columnVisibility, columnSizing])
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const stretchRequiredWidth = fixedColsWidth + NAME_COLUMN_MIN_WIDTH + (showRowGutter ? SPREADSHEET_ROW_GUTTER_WIDTH : 0)
  const effectiveStretch = useElementFitsWidth(scrollElement, stretchRequiredWidth, stretchNameColumn)
  const stretchedColumnId = effectiveStretch && columnVisibility.name !== false ? "name" : undefined
  const widenSelect = copyGroupsReady && columnVisibility.name === false
  const effectiveColumnSizing = useMemo(() => {
    const sizing = widenSelect ? { ...columnSizing, select: GROUPED_SELECT_COLUMN_WIDTH } : columnSizing
    if (!effectiveStretch) return sizing
    return { ...sizing, name: NAME_COLUMN_MIN_WIDTH }
  }, [effectiveStretch, columnSizing, widenSelect])

  const table = useTable({
    features: torrentTableFeatures,
    data: visibleRows,
    columns,
    manualSorting: !isCrossSeedFiltering,
    manualFiltering: !isCrossSeedFiltering,
    getRowId: (row: Torrent, index: number) => {
      const baseIdentity = row.hash ?? row.infohash_v1 ?? row.infohash_v2
      const crossInstanceId = (row as Partial<CrossInstanceTorrent>).instanceId

      if (!baseIdentity) {
        return `row-${index}`
      }

      if (typeof crossInstanceId === "number" && crossInstanceId > 0) {
        return `${crossInstanceId}:${baseIdentity}`
      }

      if ((torrentIdentityCounts.get(baseIdentity) ?? 0) > 1) {
        return `${baseIdentity}-${index}`
      }

      return baseIdentity
    },
    state: {
      sorting,
      columnSizing: effectiveColumnSizing,
      columnVisibility,
      columnOrder,
      ...(isCrossSeedFiltering && {
        columnFilters: columnFilters.map(filter => ({
          id: filter.columnId,
          value: filter.value,
        })),
      }),
    },
    onSortingChange: setSorting,
    onColumnSizingChange: setColumnSizing,
    onColumnVisibilityChange: setColumnVisibility,
    onColumnOrderChange: setColumnOrder,
    enableColumnResizing: true,
    columnResizeMode: "onChange" as const,
  })

  leafColumnIdsRef.current = () => table.getAllLeafColumns().map(col => col.id)

  const {
    compactSortOptions,
    currentCompactSortLabel,
    handleCompactSortFieldChange,
    handleCompactSortOrderToggle,
  } = useCompactViewSort({
    table,
    columnVisibility,
    columnOrder,
    activeSortField,
    activeSortOrder,
    setSorting,
  })

  const allRowsLoaded = isAllRowsLoaded({
    isLoading,
    isSwitching,
    showsPreviousScope,
    hasLoadedAll,
    totalCount,
    loadedCount: torrents.length,
  })

  const {
    actionTarget,
    liveKeys,
    selectedTotalSize,
    selectedFormattedSize,
    totalSize,
    excludedSize,
  } = useTorrentSelectionDerivations({
    selection,
    getSelectionIdentity,
    getVisibleRows: () => table.getRowModel().rows,
    sortedTorrents,
    isGrouped: hasGroups,
    columnFiltersExpr,
    clientSideFiltering: isCrossSeedFiltering,
    filters,
    search: effectiveSearch,
    stats,
    totalCount,
    allRowsLoaded,
    isCrossInstanceEndpoint,
    instanceId,
    instanceIds,
  })
  const effectiveSelectionCount = actionTarget.count
  const selectAllTarget = actionTarget.kind === "selectAll" ? actionTarget.selectAll : undefined

  const queryClient = useQueryClient()

  const [altSpeedOverride, setAltSpeedOverride] = useState<boolean | null>(null)
  const serverAltSpeedEnabled = effectiveServerState?.use_alt_speed_limits
  const hasAltSpeedStatus = typeof serverAltSpeedEnabled === "boolean"
  const isAltSpeedKnown = altSpeedOverride !== null || hasAltSpeedStatus
  const altSpeedEnabled = altSpeedOverride ?? serverAltSpeedEnabled ?? false
  const AltSpeedIcon = altSpeedEnabled ? Turtle : Rabbit
  const altSpeedIconClass = isAltSpeedKnown ? altSpeedEnabled ? "text-destructive" : "text-success" : "text-muted-foreground"

  useEffect(() => {
    setAltSpeedOverride(null)
  }, [instanceId])

  const { mutateAsync: toggleAltSpeedLimits, isPending: isTogglingAltSpeed } = useMutation({
    mutationFn: () => api.toggleAlternativeSpeedLimits(instanceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["torrents-list", instanceId] })
      queryClient.invalidateQueries({ queryKey: ["alternative-speed-limits", instanceId] })
    },
    onError: (error: Error) => toast.error(incognitoMode ? t("common:errors.altSpeedToggleHidden") : t("common:errors.altSpeedToggle", { message: formatErrorMessage(error.message) })),
  })

  useEffect(() => {
    if (altSpeedOverride === null) {
      return
    }

    if (serverAltSpeedEnabled === altSpeedOverride) {
      setAltSpeedOverride(null)
    }
  }, [serverAltSpeedEnabled, altSpeedOverride])


  const handleToggleAltSpeedLimits = useCallback(async () => {
    if (isTogglingAltSpeed) {
      return
    }

    const current = altSpeedOverride ?? serverAltSpeedEnabled ?? false
    const next = !current

    setAltSpeedOverride(next)

    try {
      await toggleAltSpeedLimits()
    } catch {
      setAltSpeedOverride(current)
    }
  }, [altSpeedOverride, serverAltSpeedEnabled, toggleAltSpeedLimits, isTogglingAltSpeed])

  const altSpeedTooltip = isAltSpeedKnown ? altSpeedEnabled ? t("statusBar.altSpeedOn") : t("statusBar.altSpeedOff") : t("statusBar.altSpeedUnknown")
  const altSpeedAriaLabel = isAltSpeedKnown ? altSpeedEnabled ? t("statusBar.disableAltSpeed") : t("statusBar.enableAltSpeed") : t("statusBar.altSpeedUnknown")

  const rawConnectionStatus = effectiveServerState?.connection_status ?? ""
  const normalizedConnectionStatus = rawConnectionStatus ? rawConnectionStatus.trim().toLowerCase() : ""
  const formattedConnectionStatus = normalizedConnectionStatus ? normalizedConnectionStatus.replace(/_/g, " ") : ""
  const connectionStatusDisplay = formattedConnectionStatus ? formattedConnectionStatus.replace(/\b\w/g, (char: string) => char.toUpperCase()) : ""
  const hasConnectionStatus = Boolean(formattedConnectionStatus)
  const isConnectable = normalizedConnectionStatus === "connected"
  const isFirewalled = normalizedConnectionStatus === "firewalled"
  const ConnectionStatusIcon = isConnectable ? Globe : isFirewalled ? BrickWallFire : hasConnectionStatus ? Ban : Globe
  const connectionStatusTooltip = hasConnectionStatus ? `${isConnectable ? t("statusBar.connectionConnectable") : connectionStatusDisplay}${listenPort ? `. ${t("statusBar.connectionPort", { port: listenPort })}` : ""}` : t("statusBar.connectionUnknown")
  const connectionStatusIconClass = hasConnectionStatus ? isConnectable ? "text-success" : isFirewalled ? "text-warning" : "text-destructive" : "text-muted-foreground"
  const connectionStatusAriaLabel = hasConnectionStatus ? t("statusBar.connectionAriaLabel", { status: connectionStatusDisplay || formattedConnectionStatus }) : t("statusBar.connectionAriaLabelUnknown")

  const listFacts = useMemo<ListFacts>(() => ({
    isCrossInstance: Boolean(isCrossInstanceEndpoint),
    isSwitching,
    categories,
    tags,
    allowSubcategories,
    capabilities,
    sortField: activeSortField,
    sortOrder: activeSortOrder,
  }), [isCrossInstanceEndpoint, isSwitching, categories, tags, allowSubcategories, capabilities, activeSortField, activeSortOrder])

  useTorrentTableNotifications({
    onFilteredDataUpdate,
    isLoading,
    instanceId,
    counts,
    categories,
    tags,
    totalCount,
    torrents,
    allowSubcategories,
    supportsTrackerHealth,
    onSelectionChange: publishSummary,
    actionTarget,
    totalSize,
    excludedSize,
    instanceIds,
    listFacts,
    liveKeys,
  })

  const fetchTorrentField = useCallback(async (
    field: TorrentFieldName,
    selection?: TorrentFieldSelection
  ): Promise<string[]> => {
    const scope: TorrentFieldScope = {
      isCrossInstance: isCrossInstanceEndpoint ?? false,
      sort: activeSortField,
      order: activeSortOrder,
      ...selectAllTarget,
    }
    const response = await api.getTorrentField(instanceId, field, buildTorrentFieldRequest(scope, selection))
    return response.values
  }, [instanceId, selectAllTarget, activeSortField, activeSortOrder, isCrossInstanceEndpoint])

  const { rows } = table.getRowModel()
  const parentRef = useRef<HTMLDivElement>(null)
  const [scrolledPastTop, setScrolledPastTop] = useState(false)
  const safeLoadedRows = Math.min(loadedRows, rows.length)
  const tableViewMode = toTableViewMode(desktopViewMode)
  const attachScrollElement = useCallback((element: HTMLDivElement | null) => {
    parentRef.current = element
    setScrollElement(element)
  }, [parentRef])

  const renderersByColumnId = useMemo(() => {
    const map = new Map<string, TorrentCellRenderer>()
    for (const col of columns) {
      const id = columnDefId(col)
      if (id && col.renderTorrentCell) {
        map.set(id, col.renderTorrentCell)
      }
    }
    return map
  }, [columns])

  const { minTableWidth, preparedLayout } = useMemo((): { minTableWidth: number; preparedLayout: PreparedTableLayout } => {
    const isDense = tableViewMode === "dense"
    const visibleLeafCols = table.getVisibleLeafColumns()
    let width = 0
    const preparedCols: PreparedTableColumn[] = []
    let pillColId: string | undefined
    let busyColId: string | undefined

    for (const col of visibleLeafCols) {
      const colId = col.id
      const size = col.getSize()
      width += size

      if (colId === "name") {
        pillColId = "name"
        busyColId = "name"
      } else {
        if (pillColId === undefined && colId !== "status_icon" && colId !== "tracker_icon") {
          pillColId = colId
        }
        if (busyColId === undefined && !ICON_COLUMNS.has(colId)) {
          busyColId = colId
        }
      }

      const renderCell = renderersByColumnId.get(colId)
      if (!renderCell) {
        continue
      }
      const center = colId === "tracker_icon" || colId === "status_icon" || (colId === "select" && centersSelectCheckbox(size))
      preparedCols.push({
        id: colId,
        width: size,
        flexGrow: colId === stretchedColumnId ? 1 : 0,
        cellClassName: isDense
          ? (center ? CELL_DENSE_CENTER : CELL_DENSE)
          : (center ? CELL_NORMAL_CENTER : CELL_NORMAL),
        renderCell,
      })
    }

    return {
      minTableWidth: width,
      preparedLayout: {
        columns: preparedCols,
        pillColId,
        busyColId,
        stretchedColumnId,
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnVisibility, columnOrder, effectiveColumnSizing, renderersByColumnId, stretchedColumnId, tableViewMode])

  const { isMac, selectAllWithShortcut } = useTorrentTableHotkeys({
    sortedTorrents,
    selectAll,
  })

  const handleDropPayload = useCallback((payload: AddTorrentDropPayload) => {
    setDropPayload(payload)
    onAddTorrentModalChange?.(true)
  }, [onAddTorrentModalChange])

  const handleDropPayloadConsumed = useCallback(() => {
    setDropPayload(null)
  }, [])

  const rowInteraction = {
    table,
    isReadOnly,
    effectiveSelectionCount,
    onTorrentSelect,
    tickRows,
    selectOnly,
    clearSelection,
  }
  const rowInteractionRef = useRef(rowInteraction)
  rowInteractionRef.current = rowInteraction

  const handleRowClick = useCallback((e: React.MouseEvent, row: TorrentRow, isSelected: boolean, isRowSelected: boolean) => {
    const s = rowInteractionRef.current
    const target = e.target as HTMLElement
    if (target.closest("[data-slot=\"checkbox\"]") || target.closest("[role=\"checkbox\"]") || target.closest(".p-1.-m-1")) {
      return
    }
    const torrent = row.original

    if (s.isReadOnly) {
      s.onTorrentSelect?.(isSelected ? null : torrent)
      return
    }

    const allRows = s.table.getRowModel().rows
    const currentIndex = allRows.findIndex(r => r.id === row.id)

    if (e.shiftKey) {
      e.preventDefault()
      if (lastSelectedIndexRef.current !== null) {
        const start = Math.min(lastSelectedIndexRef.current, currentIndex)
        const end = Math.max(lastSelectedIndexRef.current, currentIndex)
        s.tickRows(allRows.slice(start, end + 1), true)
      } else {
        s.tickRows([row], true)
        lastSelectedIndexRef.current = currentIndex
      }
      return
    }

    if (e.ctrlKey || e.metaKey) {
      s.tickRows([row], !isRowSelected)
      lastSelectedIndexRef.current = currentIndex
      return
    }

    if (isSelected && isRowSelected && s.effectiveSelectionCount <= 1) {
      s.clearSelection()
      s.onTorrentSelect?.(null)
      return
    }

    s.selectOnly(torrent, currentIndex)
    if (!isSelected) {
      s.onTorrentSelect?.(torrent)
    }
  }, [lastSelectedIndexRef])

  const handleRowContextMenu = useCallback((row: TorrentRow, isRowSelected: boolean) => {
    const s = rowInteractionRef.current
    if (s.isReadOnly) {
      return
    }
    if (!isRowSelected) {
      s.selectOnly(row.original, s.table.getRowModel().rows.findIndex(r => r.id === row.id))
    }
  }, [])

  const handleRowPointerDown = useCallback((event: React.PointerEvent, torrent: Torrent) => {
    if (event.pointerType === "touch" || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
      return
    }
    if (event.target instanceof Element && event.target.closest("button, a, input, [role=\"checkbox\"], [data-slot=\"checkbox\"]")) {
      return
    }
    prefetchTorrentDetails(queryClient, getTorrentTargetInstanceId(torrent, instanceId), torrent.hash)
  }, [queryClient, instanceId])

  const rowMenuProps = useMemo<TorrentRowMenuProps>(() => ({
    instanceId,
    readOnly: isReadOnly,
    actionTarget,
    onTorrentSelect,
    onPick: pickBulkAction,
    onWarm: warmBulkAction,
    canRun: canRunBulkAction,
    canCrossSeedSearch,
    onCrossSeedSearch,
    isCrossSeedSearching,
    onManualCrossSeed,
    onFilterChange,
    onFetchTorrentField: fetchTorrentField,
  }), [instanceId, isReadOnly, actionTarget, onTorrentSelect, pickBulkAction, warmBulkAction, canRunBulkAction, canCrossSeedSearch, onCrossSeedSearch, isCrossSeedSearching, onManualCrossSeed, onFilterChange, fetchTorrentField])

  const showCompactCheckbox = table.getColumn("select")?.getIsVisible() !== false
  const compactRowProps = useMemo<CompactRowSharedProps>(() => ({
    showCheckbox: showCompactCheckbox,
    incognito,
    speedUnit,
    supportsTrackerHealth,
    trackerIcons,
    trackerCustomizationLookup,
    onCheckboxPointerDown: handleCheckboxPointerDown,
    onCheckboxChange: handleCheckboxChange,
  }), [showCompactCheckbox, incognito, speedUnit, supportsTrackerHealth, trackerIcons, trackerCustomizationLookup, handleCheckboxPointerDown, handleCheckboxChange])

  return (
    <>
      <SelectAllHotkey
        onSelectAll={selectAllWithShortcut}
        isMac={isMac}
        enabled={!isReadOnly && sortedTorrents.length > 0}
      />
      <div className="relative h-full flex flex-col">
        <div className="flex flex-col gap-2 flex-shrink-0">
          <div className="flex items-center gap-1 sm:gap-2">
            <div className="flex gap-1 sm:gap-2 flex-shrink-0">

              {(() => {
                const container = typeof document !== "undefined" ? document.getElementById("header-search-actions") : null
                const actions = (
                  <>
                    <GroupCopiesToolbar groupCopies={groupCopiesSetting} onToggleGroupCopies={toggleGroupCopies} />
                    {desktopViewMode === "compact" && compactSortOptions.length > 0 && (
                      <div className="flex items-center">
                        <DropdownMenu>
                          <Tooltip disableHoverableContent={true}>
                            <TooltipTrigger
                              asChild
                              onFocus={(e) => {
                                e.preventDefault()
                              }}
                            >
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 px-2 text-xs font-medium gap-1"
                                >
                                  <ArrowUpDown className="h-3.5 w-3.5" />
                                  <span className="truncate">{currentCompactSortLabel}</span>
                                </Button>
                              </DropdownMenuTrigger>
                            </TooltipTrigger>
                            <TooltipContent>{t("tableView.changeSortField")}</TooltipContent>
                          </Tooltip>
                          <DropdownMenuContent align="end" className="w-56 max-h-72 overflow-y-auto">
                            <DropdownMenuLabel>{t("mobileCards.sortBy")}</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuRadioGroup
                              value={activeSortField}
                              onValueChange={(value) => handleCompactSortFieldChange(value as TorrentSortOptionValue)}
                            >
                              {compactSortOptions.map(option => (
                                <DropdownMenuRadioItem key={option.value} value={option.value} className="text-sm">
                                  {t(option.labelKey)}
                                </DropdownMenuRadioItem>
                              ))}
                            </DropdownMenuRadioGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        <Tooltip disableHoverableContent={true}>
                          <TooltipTrigger
                            asChild
                            onFocus={(e) => {
                              e.preventDefault()
                            }}
                          >
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              onClick={handleCompactSortOrderToggle}
                              aria-label={`${t("sort.label")} ${activeSortOrder === "desc" ? t("sort.ascending") : t("sort.descending")}`}
                            >
                              {activeSortOrder === "desc" ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronUp className="h-4 w-4" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t("tableView.sortDirection", { direction: activeSortOrder === "desc" ? t("tableView.ascending") : t("tableView.descending") })}</TooltipContent>
                        </Tooltip>
                      </div>
                    )}

                    {columnFilters.length > 0 && (
                      <Tooltip>
                        <TooltipTrigger
                          asChild
                          onFocus={(e) => {
                            e.preventDefault()
                          }}
                        >
                          <Button
                            variant="outline"
                            size="icon"
                            className="relative mr-1"
                            onClick={() => setColumnFilters([])}
                          >
                            <X className="h-4 w-4" />
                            <span className="sr-only">{t("tableView.clearAllColumnFilters", { count: columnFilters.length })}</span>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("tableView.clearAllColumnFilters", { count: columnFilters.length })}</TooltipContent>
                      </Tooltip>
                    )}

                    {desktopViewMode !== "compact" && (
                      <>
                        <Tooltip disableHoverableContent={true}>
                          <TooltipTrigger asChild onFocus={(e) => e.preventDefault()}>
                            <Button
                              variant="outline"
                              size="icon"
                              className={stretchNameColumn && !effectiveStretch ? "text-muted-foreground" : undefined}
                              onClick={toggleStretchNameColumn}
                            >
                              {stretchNameColumn
                                ? <Minimize2 className="h-4 w-4" />
                                : <Maximize2 className="h-4 w-4" />}
                              <span className="sr-only">{stretchNameColumn ? t("tableView.scrollMode") : t("tableView.stretchMode")}</span>
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            {stretchNameColumn ? t("tableView.scrollMode") : t("tableView.stretchMode")}
                            {stretchNameColumn && !effectiveStretch && (
                              <span className="block font-normal">{t("tableView.stretchInactive")}</span>
                            )}
                          </TooltipContent>
                        </Tooltip>

                        <DropdownMenu>
                          <Tooltip disableHoverableContent={true}>
                            <TooltipTrigger
                              asChild
                              onFocus={(e) => {
                                e.preventDefault()
                              }}
                            >
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="outline"
                                  size="icon"
                                >
                                  <Columns3 className="h-4 w-4" />
                                  <span className="sr-only">{t("tableView.toggleColumns")}</span>
                                </Button>
                              </DropdownMenuTrigger>
                            </TooltipTrigger>
                            <TooltipContent>{t("tableView.toggleColumns")}</TooltipContent>
                          </Tooltip>
                          <DropdownMenuContent align="end" className="w-64">
                            <ColumnsMenuHeader instanceId={instanceId} instanceName={instance?.name} />
                            <DropdownMenuSeparator />
                            <ColumnOrderMenu
                              table={table}
                              columnOrder={columnOrder}
                              sensors={sensors}
                              onDragEnd={onDragEnd}
                            />
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                  </>
                )

                return container ? createPortal(actions, container) : actions
              })()}

              {instanceId > 0 && (
                <AddTorrentDialog
                  instanceId={instanceId}
                  open={addTorrentModalOpen}
                  onOpenChange={onAddTorrentModalChange}
                  dropPayload={dropPayload}
                  onDropPayloadConsumed={handleDropPayloadConsumed}
                  torrents={torrents}
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col flex-1 min-h-0 mt-2 sm:mt-0 overflow-hidden">
          <TorrentDropZone
            ref={attachScrollElement}
            {...themeArea("torrent-table")}
            className="relative flex-1 overflow-auto overscroll-y-none scrollbar-thin select-none will-change-transform contain-paint"
            role="grid"
            aria-label={t("tableView.tableAriaLabel")}
            aria-rowcount={copyGroupsReady ? -1 : totalCount}
            aria-colcount={table.getVisibleLeafColumns().length}
            aria-busy={isLoading || undefined}
            onDropPayload={handleDropPayload}
          >
            {torrents.length === 0 && !isLoading && (
              <div
                className={cn(
                  "absolute inset-0 flex items-center justify-center z-40 animate-in fade-in duration-300",
                  narrowing.active.length === 0 && "pointer-events-none"
                )}
              >
                <TorrentListEmptyState
                  narrowing={narrowing}
                  onAddTorrent={instanceId > 0 && !isReadOnly && onAddTorrentModalChange ? () => onAddTorrentModalChange(true) : undefined}
                  showDropHint={instanceId > 0 && !isReadOnly}
                />
              </div>
            )}

            <div style={{ position: "relative", minWidth: "min-content" }}>
              <TableColumnHeader
                table={table}
                sensors={sensors}
                onDragEnd={onDragEnd}
                columnFilters={columnFilters}
                setColumnFilters={setColumnFilters}
                minTableWidth={minTableWidth}
                viewMode={desktopViewMode}
                showRowGutter={showRowGutter}
                stretchedColumnId={stretchedColumnId}
              />

              <TorrentTableBody
                parentRef={parentRef}
                rows={rows}
                sortedTorrentsLength={sortedTorrents.length}
                totalCount={totalCount}
                loadedRows={loadedRows}
                hasMoreRows={hasMoreRows}
                reportNearEnd={reportNearEnd}
                hasLoadedAll={hasLoadedAll}
                isLoading={isLoading}
                isLoadingMore={isLoadingMore}
                showsPreviousScope={showsPreviousScope}
                listKey={listKey}
                instanceId={instanceId}
                isReadOnly={isReadOnly}
                desktopViewMode={desktopViewMode}
                tableViewMode={tableViewMode}
                minTableWidth={minTableWidth}
                showRowGutter={showRowGutter}
                preparedLayout={preparedLayout}
                selectedTorrent={selectedTorrent}
                isAllSelected={isAllSelected}
                selectedKeys={selectedKeys}
                rangeRun={rangeRun}
                lastSelectedIndexRef={lastSelectedIndexRef}
                hasSelection={hasSelection}
                isTorrentSelected={isTorrentSelected}
                getSelectionIdentity={getSelectionIdentity}
                selectOnly={selectOnly}
                extendRange={extendRange}
                clearSelection={clearSelection}
                onTorrentSelect={onTorrentSelect}
                revealTorrent={revealTorrent}
                onRevealDone={onRevealDone}
                busyKeys={busyKeys}
                describeCopyGroupRow={describeCopyGroupRow}
                sortedColumnId={sortedColumnId}
                toggleGroup={toggleGroup}
                menu={rowMenuProps}
                compact={compactRowProps}
                onRowClick={handleRowClick}
                onRowContextMenu={handleRowContextMenu}
                onRowPointerDown={handleRowPointerDown}
                onScrolledPastThreshold={setScrolledPastTop}
              />
              {torrents.length === 0 && isLoading && (
                <TorrentTableSkeleton
                  columns={table.getVisibleLeafColumns().map(column => ({ id: column.id, size: column.getSize() }))}
                  viewMode={desktopViewMode}
                  minWidth={minTableWidth}
                  stretchedColumnId={stretchedColumnId}
                />
              )}
            </div>
          </TorrentDropZone>

          {(() => {
            const statusBarContent = (
              <div ref={keepToastsAbove} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 border-t flex-shrink-0 select-none">
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  {hasStreamStatusDetails ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div
                          className="flex items-center gap-1.5 cursor-default text-[11px]"
                          role={streamStatus.dotOnly ? "img" : undefined}
                          aria-label={streamStatus.dotOnly ? streamStatus.label : undefined}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full transition",
                              streamToneStyles.dotClass,
                              streamStatus.animate && "animate-pulse"
                            )}
                          />
                          {hasStreamStatusLabel && !streamStatus.dotOnly && (
                            <span className={cn("opacity-80", streamToneStyles.textClass)}>{streamStatus.label}</span>
                          )}
                          {streamStatus.dataAge && <span className="opacity-70">· {streamStatus.dataAge}</span>}
                        </div>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">
                        <div className="space-y-1">
                          {hasStreamStatusLabel && <p className="font-medium">{streamStatus.label}</p>}
                          {streamStatus.message && <p>{streamStatus.message}</p>}
                          {streamStatus.secondary && <p className="text-muted-foreground">{streamStatus.secondary}</p>}
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    <div className="flex items-center cursor-default text-[11px]">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full transition",
                          streamToneStyles.dotClass,
                          streamStatus.animate && "animate-pulse"
                        )}
                      />
                    </div>
                  )}
                  <div>
                    {effectiveSelectionCount > 0 ? (
                      <>
                        <span>
                          {isAllSelected && excludedFromSelectAll.size === 0 ? t("statusBar.allSelected") : t("statusBar.selected", { count: effectiveSelectionCount })}
                          {selectedTotalSize > 0 && <> • {selectedFormattedSize}</>}
                        </span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="hidden sm:inline-block ml-2 text-xs opacity-70 cursor-help">
                              {t("statusBar.selectionShortcuts")}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <div className="text-xs">
                              <div>{t("statusBar.shiftClick")}</div>
                              <div>{t("statusBar.ctrlClick", { modifier: isMac ? "Cmd" : "Ctrl" })}</div>
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      </>
                    ) : (
                      <>
                        {isLoading && !isCachedData && !isStaleData && torrents.length === 0 ? (
                          <LoadingTorrents spinner />
                        ) : totalCount === 0 ? (
                          emptyStateMessage
                        ) : (
                          <>
                            {hasLoadedAll ? t("statusBar.torrentCount", { count: torrents.length }) : t("statusBar.torrentsLoaded", { loaded: torrents.length, total: totalCount })}
                            {hasLoadedAll && safeLoadedRows < rows.length && ` ${t("statusBar.scrollForMore")}`}
                            {(showsPreviousScope || isLoadingMore) && <BusyMark className="ml-1.5 align-middle" />}
                            {isLoadingMore && <span className="sr-only">{t("statusBar.loadingMore")}</span>}
                          </>
                        )}
                      </>
                    )}
                  </div>
                  {copyGroupsReady === false && (
                    <CopyGroupingNote className="flex" dim />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                  <div className="flex items-center gap-2 pr-2 border-r last:border-r-0 last:pr-0">
                    <ChevronDown className="h-3 w-3 text-muted-foreground"/>
                    <span className="font-medium">{formatSpeedWithUnit(footerSpeeds.downloadSpeed, speedUnit)}</span>
                    <span className="font-medium">({formatBytes(footerSpeeds.downloadData)})</span>
                    <ChevronUp className="h-3 w-3 text-muted-foreground"/>
                    <span className="font-medium">{formatSpeedWithUnit(footerSpeeds.uploadSpeed, speedUnit)}</span>
                    <span className="font-medium">({formatBytes(footerSpeeds.uploadData)})</span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSpeedUnit(speedUnit === "bytes" ? "bits" : "bytes")}
                          className="h-6 px-2 text-xs text-muted-foreground hover:text-accent-foreground"
                        >
                          <ArrowUpDown className="h-3 w-3" />
                          <span>{speedUnit === "bytes" ? unitLabel("MiB", true) : unitLabel("Mb", true)}</span>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {speedUnit === "bytes" ? t("statusBar.switchToBits") : t("statusBar.switchToBytes")}
                      </TooltipContent>
                    </Tooltip>
                    {!isAllInstancesView && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => void handleToggleAltSpeedLimits()}
                            disabled={isTogglingAltSpeed}
                            aria-pressed={isAltSpeedKnown ? altSpeedEnabled : undefined}
                            aria-label={altSpeedAriaLabel}
                            className={cn(
                              "h-6 w-6 text-muted-foreground hover:text-accent-foreground",
                              "disabled:opacity-60 disabled:cursor-not-allowed"
                            )}
                          >
                            {isTogglingAltSpeed ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <AltSpeedIcon className={cn("h-3 w-3", altSpeedIconClass)} />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{altSpeedTooltip}</TooltipContent>
                      </Tooltip>
                    )}
                    {instance?.reannounceSettings?.enabled && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              void navigate({
                                to: "/automations",
                                search: { tab: "reannounce" },
                              })
                            }}
                            className="h-6 w-6 text-muted-foreground hover:text-accent-foreground"
                          >
                            <RefreshCcw className="h-4 w-4 text-success" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("statusBar.reannounceEnabled")}</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pr-2 border-r last:border-r-0 last:pr-0">
                    <DisplayProfileChip />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={cycleViewMode}
                      className={cn(
                        "h-6 px-2 text-xs hover:text-accent-foreground",
                        "text-muted-foreground"
                      )}
                    >
                      {desktopViewMode === "normal" ? (
                        <TableIcon className="h-3 w-3" />
                      ) : desktopViewMode === "dense" ? (
                        <Rows3 className="h-3 w-3" />
                      ) : (
                        <LayoutGrid className="h-3 w-3" />
                      )}
                      <span className="hidden sm:inline">
                        {desktopViewMode === "normal" ? t("statusBar.viewModes.table") : desktopViewMode === "dense" ? t("statusBar.viewModes.dense") : t("statusBar.viewModes.stacked")}
                      </span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setIncognitoMode(!incognitoMode)}
                      className={cn(
                        "h-6 px-2 text-xs hover:text-accent-foreground",
                        incognitoMode ? "text-foreground" : "text-muted-foreground"
                      )}
                    >
                      {incognitoMode ? (
                        <EyeOff className="h-3 w-3" />
                      ) : (
                        <Eye className="h-3 w-3" />
                      )}
                      <span className="hidden sm:inline">
                        {incognitoMode ? t("statusBar.incognitoOn") : t("statusBar.incognitoOff")}
                      </span>
                    </Button>
                  </div>
                  {effectiveServerState?.free_space_on_disk !== undefined && (
                    <div className="flex items-center gap-2 pr-2 border-r last:border-r-0 last:pr-0">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="flex items-center h-6 px-2 text-xs text-muted-foreground">
                            <HardDrive  aria-hidden="true" className="h-3 w-3 mr-1"/>
                            <span className="ml-auto font-medium truncate">{formatBytesOrFallback(effectiveServerState.free_space_on_disk, t("common:status.unknown"))}</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{t("statusBar.freeSpace")}</TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <ExternalIPAddress
                      address={effectiveServerState?.last_external_address_v4}
                      incognitoMode={incognitoMode}
                      label="IPv4"
                    />
                    <ExternalIPAddress
                      address={effectiveServerState?.last_external_address_v6}
                      incognitoMode={incognitoMode}
                      label="IPv6"
                    />
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={0}
                          aria-label={connectionStatusAriaLabel}
                          className={cn(
                            "inline-flex h-6 w-6 items-center justify-center rounded-md border border-transparent",
                            "text-muted-foreground",
                            connectionStatusIconClass
                          )}
                        >
                          <ConnectionStatusIcon className="h-3 w-3" aria-hidden="true"/>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[220px]">
                        <p>{connectionStatusTooltip}</p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </div>
            )
            return statusBarContainer ? createPortal(statusBarContent, statusBarContainer) : statusBarContent
          })()}
        </div>

        {instance && instanceId > 0 && (
          <InstancePreferencesDialog
            open={preferencesOpen}
            onOpenChange={setPreferencesOpen}
            instanceId={instanceId}
            instanceName={instance.name}
          />
        )}

        <ScrollToTopButton scrollContainerRef={parentRef} visible={scrolledPastTop} />
      </div>
    </>
  )
});
