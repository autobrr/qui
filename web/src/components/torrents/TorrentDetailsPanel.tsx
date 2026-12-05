/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListPlaceholder } from "@/components/kit/Placeholder"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TapMenu } from "@/components/ui/tap-menu"
import { Textarea } from "@/components/ui/textarea"
import { useDiscScans } from "@/hooks/useDiscScans"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { usePersistedTabState } from "@/hooks/usePersistedTabState"
import { prefetchTorrentDetailTab, propertiesFromRow, useTorrentDetailTab, type TorrentDetailTab } from "@/hooks/useTorrentDetailTab"
import { useQueueLimits } from "@/hooks/usePreferenceValues"
import { useUnregisteredDeleteWarning } from "@/hooks/useUnregisteredDeleteWarning"
import { api } from "@/lib/api"
import { getMatchTypeLabel, useLocalCrossSeedMatches } from "@/lib/cross-seed-utils"
import { DEFAULT_FILE_SORT } from "@/lib/file-tree"
import { useIncognito } from "@/lib/incognito"
import { matchPeerClient } from "@/lib/peer-client-icons"
import { formatSpeedWithUnit, useSpeedUnits } from "@/lib/speedUnits"
import { canBanPeer } from "@/lib/torrent-peer-address"
import { getStatusBadgeProps } from "@/lib/torrent-table/row-display"
import { themeArea } from "@/lib/theme-areas"
import { resolveTorrentHashes } from "@/lib/torrent-utils"
import { formatReannounceIn } from "@/lib/torrent-state-utils"
import { breakableName, cn, copyTextToClipboard, formatBytes, formatCount, formatPercent } from "@/lib/utils"
import type { SortedPeer, Torrent, TorrentFile, TorrentTracker } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Ban, ChevronRight, Copy, FolderTree, Info, Link2, Loader2, RadioTower, Trash2, UserPlus, Users, X } from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { CategoryTagBadges } from "./details/CategoryTagBadges"
import { LoadFailed } from "./details/LoadFailed"
import { MobileGeneralTab } from "./details/MobileGeneralTab"
import { matchKey } from "./details/optimistic-edits"
import { TabCount, TrackerHealthMark } from "./details/TabHints"
import { useDeleteFromDetails } from "./details/useDeleteFromDetails"
import { useDetailEdits, type SendBulkAction } from "./details/useDetailEdits"
import { CrossSeedTable, GeneralTabHorizontal, PeersTable, TorrentFileTable, TrackersTable, WebSeedsTable } from "./details"
import { PeerClientIcon } from "./details/PeerClientIcon"
import { RecentlyUnregisteredWarning } from "./RecentlyUnregisteredWarning"
import { MobileDetailsHeader, MobilePane, MobilePeerRow, MobileSectionTitle, MobileTrackerList, MobileWebSeedList } from "./details/MobileDetails"
import { EditTrackerDialog, RenameTorrentFileDialog, RenameTorrentFolderDialog } from "./TorrentDialogs"
import { TorrentDiscReportDialog } from "./TorrentDiscReportDialog"
import { TorrentFileMediaInfoDialog } from "./TorrentFileMediaInfoDialog"
import { TorrentFileSortBar, TorrentFileTree } from "./TorrentFileTree"

interface TorrentDetailsPanelProps {
  instanceId: number;
  torrent: Torrent | null;
  initialTab?: string;
  onInitialTabConsumed?: () => void;
  layout: "horizontal" | "mobile";
  onClose?: () => void;
  onNavigateToTorrent?: (instanceId: number, torrentHash: string) => void;
}

const TAB_VALUES = ["general", "trackers", "peers", "webseeds", "content", "crossseed"] as const
type TabValue = typeof TAB_VALUES[number]
const DEFAULT_TAB: TabValue = "general"
const TAB_STORAGE_KEY = "torrent-details-last-tab"

function isTabValue(value: string): value is TabValue {
  return TAB_VALUES.includes(value as TabValue)
}

const MOBILE_SECTIONS = [
  { value: "general", icon: Info, labelKey: "detailsPanel.tabs.general" },
  { value: "trackers", icon: RadioTower, labelKey: "detailsPanel.tabs.trackers" },
  { value: "peers", icon: Users, labelKey: "detailsPanel.tabs.peers" },
  { value: "content", icon: FolderTree, labelKey: "detailsPanel.tabs.content" },
  { value: "crossseed", icon: Link2, labelKey: "detailsPanel.tabs.crossSeed" },
] as const

const MOBILE_SECTION = "m-0 flex min-h-0 flex-1 flex-col"
const METADATA_STATES: ReadonlySet<string> = new Set(["metaDL", "forcedMetaDL"])



export const TorrentDetailsPanel = memo(function TorrentDetailsPanel({ instanceId, torrent, initialTab, onInitialTabConsumed, layout, onClose, onNavigateToTorrent }: TorrentDetailsPanelProps) {
  const { t } = useTranslation("torrents")
  const [storedTab, setActiveTab] = usePersistedTabState<TabValue>(TAB_STORAGE_KEY, DEFAULT_TAB, isTabValue)
  const isMobile = layout === "mobile"
  const activeTab = isMobile && storedTab === "webseeds" ? "trackers" : storedTab

  useEffect(() => {
    if (initialTab && isTabValue(initialTab)) {
      setActiveTab(initialTab)
      onInitialTabConsumed?.()
    }
  }, [initialTab, onInitialTabConsumed, setActiveTab])

  const [showAddPeersDialog, setShowAddPeersDialog] = useState(false)
  const [showBanPeerDialog, setShowBanPeerDialog] = useState(false)
  const [peersToAdd, setPeersToAdd] = useState("")
  const [peerToBan, setPeerToBan] = useState<SortedPeer | null>(null)
  const [isReady, setIsReady] = useState(false)
  const queueLimits = useQueueLimits(instanceId)
  const { data: capabilities } = useInstanceCapabilities(instanceId)
  const queryClient = useQueryClient()
  const [speedUnit] = useSpeedUnits()
  const incognito = useIncognito()
  const sendBulkAction: SendBulkAction = (scope, body) => api.bulkAction(scope, body)
  const edits = useDetailEdits(instanceId, sendBulkAction)
  const pendingFileIndices = edits.pendingFileIndices(torrent?.hash)
  const { mutate: setFilePriority } = edits.setFilePriority
  const [fileSort, setFileSort] = useState(DEFAULT_FILE_SORT)
  const supportsFilePriority = capabilities?.supportsFilePriority ?? false
  const { data: instances } = useQuery({ queryKey: ["instances"], queryFn: () => api.getInstances(), staleTime: 60000 })
  const canReadContent = instances?.find(i => i.id === instanceId)?.capabilities.content ?? false
  const [selectedCrossSeedTorrents, setSelectedCrossSeedTorrents] = useState<Set<string>>(() => new Set())
  const [showDeleteCrossSeedDialog, setShowDeleteCrossSeedDialog] = useState(false)
  const [deleteCrossSeedFiles, setDeleteCrossSeedFiles] = useState(false)
  const [showDeleteCurrentDialog, setShowDeleteCurrentDialog] = useState(false)
  const [deleteCurrentFiles, setDeleteCurrentFiles] = useState(false)
  const currentTorrents = useMemo(() => torrent ? [torrent] : [], [torrent])
  const unregisteredWarning = useUnregisteredDeleteWarning({ open: showDeleteCurrentDialog, instanceId, torrents: currentTorrents })
  const [showEditTrackerDialog, setShowEditTrackerDialog] = useState(false)
  const [trackerToEdit, setTrackerToEdit] = useState<TorrentTracker | null>(null)
  const supportsTrackerEditing = capabilities?.supportsTrackerEditing ?? false
  useEffect(() => {
    setIsReady(false)
    const timer = setTimeout(() => setIsReady(true), 150)
    return () => clearTimeout(timer)
  }, [torrent?.hash])

  useEffect(() => {
    setSelectedCrossSeedTorrents(new Set())
  }, [torrent?.hash])

  const handleTabChange = useCallback((value: string) => {
    const nextTab = isTabValue(value) ? value : DEFAULT_TAB
    setActiveTab(nextTab)
  }, [setActiveTab])

  const isContentTabActive = activeTab === "content"
  const isCrossSeedTabActive = activeTab === "crossseed"
  const readyHash = torrent && isReady ? torrent.hash : null
  const general = useTorrentDetailTab(instanceId, readyHash, "general", torrent?.hash ?? null)
  const loadedProperties = general.data?.properties


  const { matchingTorrents, matchesError, isLoadingMatches, allInstances } = useLocalCrossSeedMatches(instanceId, torrent, isCrossSeedTabActive)

  const instanceById = useMemo(
    () => new Map(allInstances.map(i => [i.id, i])),
    [allInstances]
  )

  const matchingTorrentsKeys = useMemo(() => {
    return matchingTorrents.map(t => `${t.instanceId}-${t.hash}`).sort().join(",")
  }, [matchingTorrents])

  useEffect(() => {
    const validKeysArray = matchingTorrentsKeys.split(",").filter(k => k)

    setSelectedCrossSeedTorrents(prev => {
      if (validKeysArray.length === 0 && prev.size === 0) {
        return prev
      }

      if (validKeysArray.length === 0) {
        return new Set()
      }

      const validKeys = new Set(validKeysArray)
      const updated = new Set(Array.from(prev).filter(key => validKeys.has(key)))

      return updated.size !== prev.size ? updated : prev
    })
  }, [matchingTorrentsKeys])

  const trackersTab = useTorrentDetailTab(instanceId, readyHash, "trackers", torrent?.hash ?? null)
  const { data: trackers, isLoading: loadingTrackers } = trackersTab

  const liveTorrent = general.data?.row ?? null
  const displayTorrent = useMemo(() => {
    if (!torrent) return null
    if (!liveTorrent) return torrent
    return { ...torrent, ...liveTorrent }
  }, [torrent, liveTorrent])
  const rowProperties = useMemo(() => displayTorrent ? propertiesFromRow(displayTorrent) : undefined, [displayTorrent])
  const properties = loadedProperties ?? rowProperties
  const propertiesPending = !loadedProperties
  const commentPending = propertiesPending && !capabilities?.supportsListFieldsV5
  const createdByPending = propertiesPending && !capabilities?.supportsListCreatedBy
  const { infohashV1: resolvedInfohashV1, infohashV2: resolvedInfohashV2 } = resolveTorrentHashes(properties, torrent ?? undefined)
  const reannounceIn = displayTorrent?.reannounce !== undefined
    ? formatReannounceIn(displayTorrent.state, displayTorrent.reannounce, t)
    : undefined

  const filesTab = useTorrentDetailTab(instanceId, isContentTabActive ? readyHash : null, "content")
  const { data: files, isLoading: loadingFiles } = filesTab

  const fileSelectionStats = useMemo(() => {
    if (!files) {
      return { totalFiles: 0, selectedFiles: 0 }
    }

    let selected = 0
    for (const file of files) {
      if (file.priority !== 0) {
        selected += 1
      }
    }

    return { totalFiles: files.length, selectedFiles: selected }
  }, [files])

  const totalFiles = fileSelectionStats.totalFiles
  const selectedFileCount = fileSelectionStats.selectedFiles
  const canSelectAll = supportsFilePriority && (files?.some(file => file.priority === 0) ?? false)
  const canDeselectAll = supportsFilePriority && (files?.some(file => file.priority !== 0) ?? false)

  const handleToggleFileDownload = useCallback((file: TorrentFile, nextSelected: boolean) => {
    if (!torrent || !supportsFilePriority) {
      return
    }

    const desiredPriority = nextSelected ? Math.max(file.priority, 1) : 0
    if (file.priority === desiredPriority || pendingFileIndices.has(file.index)) {
      return
    }

    setFilePriority({ indices: [file.index], priority: desiredPriority, hash: torrent.hash })
  }, [pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const handleToggleFileRange = useCallback((indices: number[], selected: boolean) => {
    if (!torrent || !supportsFilePriority || !files || indices.length === 0) {
      return
    }

    const rangeSet = new Set(indices)
    const targetIndices = files
      .filter(file => rangeSet.has(file.index))
      .filter(file => !pendingFileIndices.has(file.index))
      .filter(file => selected ? file.priority === 0 : file.priority !== 0)
      .map(file => file.index)

    if (targetIndices.length === 0) {
      return
    }

    setFilePriority({ indices: targetIndices, priority: selected ? 1 : 0, hash: torrent.hash })
  }, [files, pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const handleSelectAllFiles = useCallback(() => {
    if (!torrent || !supportsFilePriority || !files) {
      return
    }

    const indices = files.filter(file => file.priority === 0 && !pendingFileIndices.has(file.index)).map(file => file.index)
    if (indices.length === 0) {
      return
    }

    setFilePriority({ indices, priority: 1, hash: torrent.hash })
  }, [files, pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const handleDeselectAllFiles = useCallback(() => {
    if (!torrent || !supportsFilePriority || !files) {
      return
    }

    const indices = files.filter(file => file.priority !== 0 && !pendingFileIndices.has(file.index)).map(file => file.index)
    if (indices.length === 0) {
      return
    }

    setFilePriority({ indices, priority: 0, hash: torrent.hash })
  }, [files, pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const handleToggleFolderDownload = useCallback((folderPath: string, selected: boolean) => {
    if (!torrent || !supportsFilePriority || !files) {
      return
    }

    const folderPrefix = folderPath + "/"
    const indices = files
      .filter(f => f.name.startsWith(folderPrefix) && !pendingFileIndices.has(f.index))
      .filter(f => selected ? f.priority === 0 : f.priority !== 0)
      .map(f => f.index)

    if (indices.length === 0) {
      return
    }

    setFilePriority({
      indices,
      priority: selected ? 1 : 0,
      hash: torrent.hash,
    })
  }, [files, pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const handleSetFilePriority = useCallback((file: TorrentFile, priority: number) => {
    if (!torrent || !supportsFilePriority || file.priority === priority || pendingFileIndices.has(file.index)) {
      return
    }

    setFilePriority({ indices: [file.index], priority, hash: torrent.hash })
  }, [pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const handleSetFolderPriority = useCallback((folderPath: string, priority: number) => {
    if (!torrent || !supportsFilePriority || !files) {
      return
    }

    const folderPrefix = folderPath + "/"
    const indices = files
      .filter(f => f.name.startsWith(folderPrefix) && !pendingFileIndices.has(f.index))
      .filter(f => f.priority !== priority)
      .map(f => f.index)

    if (indices.length === 0) {
      return
    }

    setFilePriority({ indices, priority, hash: torrent.hash })
  }, [files, pendingFileIndices, setFilePriority, supportsFilePriority, torrent])

  const isPeersTabActive = activeTab === "peers"

  useEffect(() => {
    if (isPeersTabActive) void import("flag-icons/css/flag-icons.min.css").catch(() => {})
  }, [isPeersTabActive])

  const peersTab = useTorrentDetailTab(instanceId, isPeersTabActive ? readyHash : null, "peers")
  const { data: peersData, isLoading: loadingPeers } = peersTab
  const { data: webseedsData, isLoading: loadingWebseeds } = useTorrentDetailTab(instanceId, readyHash, "webseeds")
  const hasWebseeds = (webseedsData?.length ?? 0) > 0

  useEffect(() => {
    if (isReady && activeTab === "webseeds" && !hasWebseeds && !loadingWebseeds) {
      setActiveTab("general")
    }
  }, [isReady, activeTab, hasWebseeds, loadingWebseeds, setActiveTab])

  const addPeersMutation = useMutation({
    mutationFn: async (peers: string[]) => {
      if (!torrent) throw new Error("No torrent selected")
      await api.addPeersToTorrents(instanceId, [torrent.hash], peers)
    },
    onSuccess: () => {
      toast.success(t("detailsPanel.toast.peersAdded"))
      setShowAddPeersDialog(false)
      setPeersToAdd("")
      queryClient.invalidateQueries({ queryKey: ["torrent-peers", instanceId, torrent?.hash] })
    },
    onError: (error) => {
      toast.error(t("detailsPanel.toast.peersFailed", { error: error.message }))
    },
  })

  const banPeerMutation = useMutation({
    mutationFn: async (peer: string) => {
      await api.banPeers(instanceId, [peer])
    },
    onSuccess: () => {
      toast.success(t("detailsPanel.toast.peerBanned"))
      setShowBanPeerDialog(false)
      setPeerToBan(null)
      queryClient.invalidateQueries({ queryKey: ["torrent-peers", instanceId, torrent?.hash] })
    },
    onError: (error) => {
      toast.error(t("detailsPanel.toast.peerBanFailed", { error: error.message }))
    },
  })

  const { mutate: editTracker } = edits.editTracker

  const handleEditTrackerConfirm = useCallback((oldURL: string, newURL: string) => {
    if (!torrent) return
    setShowEditTrackerDialog(false)
    setTrackerToEdit(null)
    editTracker({ hash: torrent.hash, oldURL, newURL })
  }, [editTracker, torrent])

  const handleEditTrackerClick = useCallback((tracker: TorrentTracker) => {
    setTrackerToEdit(tracker)
    setShowEditTrackerDialog(true)
  }, [])

  const getTrackerDomain = useCallback((url: string): string => {
    try {
      return new URL(url).hostname
    } catch {
      return url
    }
  }, [])

  const [showRenameFileDialog, setShowRenameFileDialog] = useState(false)
  const [renameFilePath, setRenameFilePath] = useState<string | null>(null)

  const { mutate: renameFile } = edits.renameFile
  const { mutate: renameFolder } = edits.renameFolder

  const [showRenameFolderDialog, setShowRenameFolderDialog] = useState(false)
  const [renameFolderPath, setRenameFolderPath] = useState<string | null>(null)

  const refreshTorrentFiles = useCallback(() => {
    if (!torrent) return
    void queryClient.invalidateQueries({ queryKey: ["torrent-files", instanceId, torrent.hash] })
  }, [instanceId, queryClient, torrent])

  const handleCopyPeer = useCallback(async (peer: SortedPeer) => {
    if (incognito.on) return
    try {
      await copyTextToClipboard(peer.key)
      toast.success(t("peersTable.toast.ipCopied"))
    } catch (err) {
      console.error("Failed to copy to clipboard:", err)
      toast.error(t("detailsPanel.toast.copyFailed"))
    }
  }, [incognito.on, t])

  const handleBanPeerClick = useCallback((peer: SortedPeer) => {
    setPeerToBan(peer)
    setShowBanPeerDialog(true)
  }, [])

  const handleBanPeerConfirm = useCallback(() => {
    if (peerToBan && canBanPeer(peerToBan)) {
      banPeerMutation.mutate(peerToBan.key)
    }
  }, [peerToBan, banPeerMutation])

  const handleAddPeersSubmit = useCallback(() => {
    const peers = peersToAdd.split(/[\n,]/).map(p => p.trim()).filter(p => p)
    if (peers.length > 0) {
      addPeersMutation.mutate(peers)
    }
  }, [peersToAdd, addPeersMutation])

  const handleToggleCrossSeedSelection = useCallback((key: string) => {
    setSelectedCrossSeedTorrents(prev => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }, [])

  const handleSelectAllCrossSeed = useCallback(() => {
    const allKeys = matchingTorrents.map(m => `${m.instanceId}-${m.hash}`)
    setSelectedCrossSeedTorrents(new Set(allKeys))
  }, [matchingTorrents])

  const handleDeselectAllCrossSeed = useCallback(() => {
    setSelectedCrossSeedTorrents(new Set())
  }, [])

  const { mutate: deleteTorrents, isPending: deleting } = useDeleteFromDetails(instanceId, torrent?.hash, sendBulkAction)

  const handleDeleteCrossSeed = useCallback(() => {
    const targets = matchingTorrents
      .filter(match => selectedCrossSeedTorrents.has(matchKey(match)))
      .map(match => ({ instanceId: match.instanceId, hash: match.hash }))
    if (targets.length === 0) return

    deleteTorrents({ targets, deleteFiles: deleteCrossSeedFiles }, {
      onSuccess: () => {
        toast.success(t("detailsPanel.toast.deletedTorrents", { count: targets.length }))
        setSelectedCrossSeedTorrents(new Set())
        setShowDeleteCrossSeedDialog(false)
      },
    })
  }, [selectedCrossSeedTorrents, matchingTorrents, deleteCrossSeedFiles, deleteTorrents, t])

  const shownHashRef = useRef(torrent?.hash)
  shownHashRef.current = torrent?.hash
  const handleDeleteCurrent = useCallback(() => {
    if (!torrent) return
    const name = incognito.torrentName(torrent)
    const hash = torrent.hash
    deleteTorrents({ targets: [{ instanceId, hash }], deleteFiles: deleteCurrentFiles }, {
      onSuccess: () => {
        toast.success(t("detailsPanel.toast.deletedTorrent", { name }))
        setShowDeleteCurrentDialog(false)
        if (shownHashRef.current === hash) onClose?.()
      },
    })
  }, [torrent, instanceId, deleteCurrentFiles, deleteTorrents, incognito, onClose, t])

  const handleRenameFileDialogOpenChange = useCallback((open: boolean) => {
    setShowRenameFileDialog(open)
    if (!open) {
      setRenameFilePath(null)
    }
  }, [])

  const handleRenameFileClick = useCallback((filePath: string) => {
    setRenameFilePath(filePath)
    setShowRenameFileDialog(true)
    refreshTorrentFiles()
  }, [refreshTorrentFiles])

  const handleRenameFileConfirm = useCallback(({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
    if (!torrent) return
    setShowRenameFileDialog(false)
    setRenameFilePath(null)
    renameFile({ hash: torrent.hash, oldPath, newPath })
  }, [renameFile, torrent])

  const handleDownloadFile = useCallback((file: TorrentFile) => {
    if (!torrent || incognito.on) return
    api.downloadContentFile(instanceId, torrent.hash, file.index)
  }, [instanceId, torrent, incognito.on])

  const [showMediaInfoDialog, setShowMediaInfoDialog] = useState(false)
  const [mediaInfoFile, setMediaInfoFile] = useState<TorrentFile | null>(null)
  const [mediaInfoTorrentHash, setMediaInfoTorrentHash] = useState<string | null>(null)

  const handleShowMediaInfo = useCallback((file: TorrentFile) => {
    if (!torrent) return
    setMediaInfoFile(file)
    setMediaInfoTorrentHash(torrent.hash)
    setShowMediaInfoDialog(true)
  }, [torrent])

  const handleMediaInfoDialogOpenChange = useCallback((open: boolean) => {
    setShowMediaInfoDialog(open)
    if (!open) {
      setMediaInfoFile(null)
      setMediaInfoTorrentHash(null)
    }
  }, [])

  const discScans = useDiscScans(instanceId, torrent?.hash ?? "", files, canReadContent)
  const [discReportPath, setDiscReportPath] = useState<string | null>(null)
  const { runsByPath: discRuns, start: { mutate: startDiscScan, reset: resetDiscScan } } = discScans
  const handleShowDiscReport = useCallback((discPath: string) => {
    resetDiscScan()
    const status = discRuns.get(discPath)?.status
    if (status === undefined || status === "canceled") startDiscScan({ discPath, force: false })
    setDiscReportPath(discPath)
  }, [discRuns, startDiscScan, resetDiscScan])

  const handleRenameFolderConfirm = useCallback(({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
    if (!torrent) return
    setShowRenameFolderDialog(false)
    setRenameFolderPath(null)
    renameFolder({ hash: torrent.hash, oldPath, newPath })
  }, [renameFolder, torrent])

  const handleRenameFolderDialogOpen = useCallback((folderPath?: string) => {
    setRenameFolderPath(folderPath ?? null)
    setShowRenameFolderDialog(true)
    refreshTorrentFiles()
  }, [refreshTorrentFiles])

  const folders = useMemo(() => {
    const folderSet = new Set<string>()
    if (files) {
      files.forEach(file => {
        const parts = file.name.split("/").filter(Boolean)
        if (parts.length <= 1) return

        let current = ""
        for (let i = 0; i < parts.length - 1; i++) {
          current = current ? `${current}/${parts[i]}` : parts[i]
          folderSet.add(current)
        }
      })
    }
    return Array.from(folderSet)
      .sort((a, b) => a.localeCompare(b))
      .map(name => ({ name }))
  }, [files])

  if (!torrent || !displayTorrent || !properties) return null

  const displayName = incognito.torrentName(torrent)
  const tempPathEnabled = Boolean(properties.download_path)
  const waitingForMetadata = METADATA_STATES.has(displayTorrent.state)
  const peerCount = (displayTorrent.num_seeds || 0) + (displayTorrent.num_leechs || 0)
  const shownPeerCount = loadingPeers && !peersData ? peerCount : peersData?.sorted_peers?.length ?? 0
  const crossSeedCount = isLoadingMatches ? undefined : matchingTorrents.length
  const trackerHealth = capabilities?.supportsTrackerHealth ? displayTorrent.tracker_health : undefined
  const prefetchTab = (tab: TorrentDetailTab) => prefetchTorrentDetailTab(queryClient, instanceId, torrent.hash, tab)
  const emptyFilesText = waitingForMetadata ? t("fileTable.waitingForMetadata") : undefined

  const dialogs = (
    <>
      <Dialog open={showAddPeersDialog} onOpenChange={setShowAddPeersDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detailsPanel.addPeers.title")}</DialogTitle>
            <DialogDescription>
              {t("detailsPanel.addPeers.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="peers">{t("detailsPanel.addPeers.label")}</Label>
              <Textarea
                id="peers"
                className="min-h-[100px]"
                placeholder={t("detailsPanel.addPeers.placeholder")}
                value={peersToAdd}
                onChange={(e) => setPeersToAdd(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddPeersDialog(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              onClick={handleAddPeersSubmit}
              disabled={!peersToAdd.trim()}
              pending={addPeersMutation.isPending}
            >
              {t("detailsPanel.addPeers.title")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showBanPeerDialog} onOpenChange={setShowBanPeerDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detailsPanel.banPeerPermanent.title")}</DialogTitle>
            <DialogDescription>
              {t("detailsPanel.banPeerPermanent.description")}
            </DialogDescription>
          </DialogHeader>
          {peerToBan && (
            <div className="space-y-2 text-sm">
              <div>
                <span className="text-muted-foreground">{t("detailsPanel.banPeerPermanent.ipAddress")}</span>
                <span className="ml-2 font-mono">{incognito.peerAddress(peerToBan.key)}</span>
              </div>
              {peerToBan.client && (
                <div>
                  <span className="text-muted-foreground">{t("peersTable.client")}:</span>
                  <span className="ml-2">{peerToBan.client}</span>
                </div>
              )}
              {peerToBan.country && (
                <div>
                  <span className="text-muted-foreground">{t("detailsPanel.banPeerPermanent.country")}</span>
                  <span className="ml-2">{peerToBan.country}</span>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowBanPeerDialog(false)
                setPeerToBan(null)
              }}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleBanPeerConfirm}
              pending={banPeerMutation.isPending}
            >
              {t("peersTable.banPeer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeleteCrossSeedDialog} onOpenChange={setShowDeleteCrossSeedDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detailsPanel.deleteSelected.title", { count: selectedCrossSeedTorrents.size })}</DialogTitle>
            <DialogDescription>
              {t("detailsPanel.deleteSelected.description", { count: selectedCrossSeedTorrents.size })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center space-x-2">
              <Checkbox
                id="delete-files"
                checked={deleteCrossSeedFiles}
                onCheckedChange={(checked) => setDeleteCrossSeedFiles(checked === true)}
              />
              <Label
                htmlFor="delete-files"
                className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
              >
                {t("deleteFilesPreference.label")}
              </Label>
            </div>
            <div className="text-sm text-muted-foreground">
              {deleteCrossSeedFiles ? (
                <p className="text-destructive">{t("detailsPanel.deleteWarnings.deleteFiles")}</p>
              ) : (
                <p>{t("detailsPanel.deleteWarnings.keepFiles", { count: selectedCrossSeedTorrents.size })}</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowDeleteCrossSeedDialog(false)}
              disabled={deleting}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteCrossSeed}
              pending={deleting}
            >
              <Trash2 />
              {t("detailsPanel.deleteSelected.confirm", { count: selectedCrossSeedTorrents.size })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeleteCurrentDialog} onOpenChange={setShowDeleteCurrentDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detailsPanel.crossSeed.deleteThisTorrent")}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {t("detailsPanel.deleteCurrent.description", { name: displayName })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <RecentlyUnregisteredWarning warning={unregisteredWarning} total={1} />
            <div className="flex items-center space-x-2">
              <Checkbox
                id="delete-current-files"
                checked={deleteCurrentFiles}
                onCheckedChange={(checked) => setDeleteCurrentFiles(checked === true)}
              />
              <Label
                htmlFor="delete-current-files"
                className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
              >
                {t("deleteFilesPreference.label")}
              </Label>
            </div>
            <div className="text-sm text-muted-foreground">
              {deleteCurrentFiles ? (
                <p className="text-destructive">{t("detailsPanel.deleteWarnings.deleteFiles")}</p>
              ) : (
                <p>{t("detailsPanel.deleteWarnings.keepFiles", { count: 1 })}</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowDeleteCurrentDialog(false)}
              disabled={deleting}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteCurrent}
              pending={deleting}
            >
              <Trash2 />
              {t("detailsPanel.deleteCurrent.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RenameTorrentFileDialog
        open={showRenameFileDialog}
        onOpenChange={handleRenameFileDialogOpenChange}
        files={files || []}
        isLoading={loadingFiles}
        onConfirm={handleRenameFileConfirm}
        initialPath={renameFilePath ?? undefined}
      />

      <RenameTorrentFolderDialog
        open={showRenameFolderDialog}
        onOpenChange={setShowRenameFolderDialog}
        folders={folders}
        isLoading={loadingFiles}
        onConfirm={handleRenameFolderConfirm}
        initialPath={renameFolderPath ?? undefined}
      />

      <EditTrackerDialog
        open={showEditTrackerDialog}
        onOpenChange={setShowEditTrackerDialog}
        instanceId={instanceId}
        tracker={trackerToEdit ? getTrackerDomain(trackerToEdit.url) : ""}
        trackerURLs={trackerToEdit ? [trackerToEdit.url] : []}
        selectedHashes={torrent ? [torrent.hash] : []}
        onConfirm={handleEditTrackerConfirm}
      />

      <TorrentFileMediaInfoDialog
        open={showMediaInfoDialog}
        onOpenChange={handleMediaInfoDialogOpenChange}
        instanceId={instanceId}
        torrentHash={mediaInfoTorrentHash ?? ""}
        file={mediaInfoFile}
      />

      <TorrentDiscReportDialog
        discPath={discReportPath}
        onClose={() => setDiscReportPath(null)}
        scans={discScans}
      />
    </>
  )

  const tabCounts = {
    trackers: displayTorrent.trackers_count,
    peers: peerCount,
    webseeds: webseedsData?.length,
    content: files?.length,
    crossseed: crossSeedCount,
  }

  if (isMobile) {
    const mobileCounts: Partial<Record<TabValue, number>> = tabCounts
    const peerList = peersData?.sorted_peers ?? Object.entries(peersData?.peers ?? {}).map(([key, peer]) => ({ key, ...peer }))
    const spinner = <ListPlaceholder rows={4} className="p-4" />
    const empty = (text: string) => <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">{text}</div>

    return (
      <div {...themeArea("details-panel")} className="h-full flex flex-col">
        <Tabs value={activeTab} onValueChange={handleTabChange} className="flex-1 flex flex-col overflow-hidden">
          <MobileDetailsHeader
            name={displayName}
            status={getStatusBadgeProps(displayTorrent, capabilities?.supportsTrackerHealth ?? false, t)}
            progress={displayTorrent.progress}
            size={formatBytes(displayTorrent.size)}
            ratio={incognito.ratio(displayTorrent)}
            onBack={onClose}
          />
          <CategoryTagBadges torrent={displayTorrent} className="flex max-h-24 shrink-0 flex-wrap gap-1.5 overflow-y-auto border-b px-4 py-2.5" />

          <TabsContent value="general" className={MOBILE_SECTION}>
            <MobilePane>
              <MobileGeneralTab
                torrent={displayTorrent}
                properties={properties}
                pending={propertiesPending}
                commentPending={commentPending}
                createdByPending={createdByPending}
                error={general.error}
                onRetry={general.retry}
                infohashV1={resolvedInfohashV1}
                infohashV2={resolvedInfohashV2}
                speedUnit={speedUnit}
                queueLimits={queueLimits}
                reannounceIn={reannounceIn}
              />
            </MobilePane>
          </TabsContent>

          <TabsContent value="trackers" className={MOBILE_SECTION}>
            <MobilePane
              header={trackers && trackers.length > 0 && (
                <MobileSectionTitle title={t("detailsPanel.sections.activeTrackers")} summary={t("detailsPanel.counts.trackers", { count: trackers.length })} />
              )}
            >
              {trackers && trackers.length > 0 ? (
                <MobileTrackerList
                  trackers={trackers}
                  onEditTracker={handleEditTrackerClick}
                  supportsTrackerEditing={supportsTrackerEditing}
                />
              ) : loadingTrackers ? spinner : trackersTab.error ? <LoadFailed onRetry={trackersTab.retry} /> : empty(t("trackersTable.noTrackersFound"))}
              {hasWebseeds && <MobileWebSeedList urls={webseedsData!.map(webseed => webseed.url)} />}
            </MobilePane>
          </TabsContent>

          <TabsContent value="peers" className={MOBILE_SECTION}>
            <MobilePane
              header={
                <div className="flex items-center justify-between gap-3">
                  <MobileSectionTitle title={t("detailsPanel.sections.connectedPeers")} summary={t("detailsPanel.counts.connectedPeers", { count: shownPeerCount })} />
                  <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={() => setShowAddPeersDialog(true)}>
                    <UserPlus className="mr-2 size-4" />
                    {t("detailsPanel.addPeers.title")}
                  </Button>
                </div>
              }
            >
              {loadingPeers && !peersData ? spinner : peerList.length > 0 ? (
                <div className="p-4">
                  <div className="divide-y rounded-lg border bg-card/50">
                    {peerList.map((peer) => {
                      const progressValue = peer.progress || 0
                      let progressPercent = Math.round(progressValue * 1000) / 10
                      if (progressPercent === 100 && progressValue !== 1) {
                        progressPercent = 99.9
                      }
                      return (
                        <TapMenu
                          key={peer.key}
                          content={
                            <>
                              <DropdownMenuItem onClick={() => handleCopyPeer(peer)} disabled={incognito.on}>
                                <Copy className="h-4 w-4 mr-2" />
                                {t("detailsPanel.actions.copyIpPort")}
                              </DropdownMenuItem>
                              {canBanPeer(peer) && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onClick={() => handleBanPeerClick(peer)} className="text-destructive focus:text-destructive">
                                    <Ban className="h-4 w-4 mr-2" />
                                    {t("detailsPanel.actions.banPeerPermanently")}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </>
                          }
                        >
                          <MobilePeerRow
                            address={incognito.peerAddress(peer.key)}
                            countryCode={peer.country_code}
                            country={peer.country}
                            client={peer.client?.trim() || matchPeerClient(peer.client, peer.peer_id_client).name || t("detailsPanel.values.unknownClient")}
                            clientIcon={<PeerClientIcon client={peer.client} peerIdClient={peer.peer_id_client} />}
                            connection={peer.connection}
                            flags={peer.flags}
                            progressPercent={progressPercent}
                            isSeeder={progressValue === 1}
                            downSpeed={(peer.dl_speed ?? 0) > 0 ? formatSpeedWithUnit(peer.dl_speed ?? 0, speedUnit) : ""}
                            upSpeed={(peer.up_speed ?? 0) > 0 ? formatSpeedWithUnit(peer.up_speed ?? 0, speedUnit) : ""}
                          />
                        </TapMenu>
                      )
                    })}
                  </div>
                </div>
              ) : peersTab.error ? <LoadFailed onRetry={peersTab.retry} /> : empty(t("peersTable.noPeersConnected"))}
            </MobilePane>
          </TabsContent>

          <TabsContent value="content" className={MOBILE_SECTION}>
            {loadingFiles && !files ? spinner : files && files.length > 0 ? (
              <>
                <div className="flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3">
                  <MobileSectionTitle
                    title={t("detailsPanel.sections.fileContents")}
                    summary={supportsFilePriority ? t("detailsPanel.counts.selectedFiles", { selected: formatCount(selectedFileCount), total: formatCount(totalFiles) }) : t("detailsPanel.counts.files", { count: files.length, files: formatCount(files.length) })}
                  />
                  {supportsFilePriority && (
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="sm" className="h-9 px-3" onClick={handleSelectAllFiles} disabled={!canSelectAll}>
                        {t("detailsPanel.actions.selectAll")}
                      </Button>
                      <Button variant="ghost" size="sm" className="h-9 px-3" onClick={handleDeselectAllFiles} disabled={!canDeselectAll}>
                        {t("detailsPanel.actions.selectNone")}
                      </Button>
                    </div>
                  )}
                </div>
                <TorrentFileSortBar sort={fileSort} supportsFilePriority={supportsFilePriority} onSortChange={setFileSort} />
                <div className="min-h-0 flex-1 px-2">
                  <TorrentFileTree
                    key={torrent.hash}
                    files={files}
                    sort={fileSort}
                    supportsFilePriority={supportsFilePriority}
                    torrentHash={torrent.hash}
                    savePath={properties.save_path}
                    onToggleFile={handleToggleFileDownload}
                    onToggleFileRange={handleToggleFileRange}
                    onToggleFolder={handleToggleFolderDownload}
                    onSetFilePriority={handleSetFilePriority}
                    onSetFolderPriority={handleSetFolderPriority}
                    onRenameFile={handleRenameFileClick}
                    onRenameFolder={handleRenameFolderDialogOpen}
                    onDownloadFile={canReadContent ? handleDownloadFile : undefined}
                    onShowMediaInfo={canReadContent ? handleShowMediaInfo : undefined}
                    discScans={discScans.runsByPath}
                    onShowDiscReport={canReadContent ? handleShowDiscReport : undefined}
                  />
                </div>
              </>
            ) : filesTab.error ? <LoadFailed onRetry={filesTab.retry} /> : empty(emptyFilesText ?? t("detailsPanel.emptyStates.noFilesFound"))}
          </TabsContent>

          <TabsContent value="crossseed" className={MOBILE_SECTION}>
            <MobilePane
              header={
                <div className="flex items-center gap-2">
                  <MobileSectionTitle
                    title={t("detailsPanel.crossSeed.title")}
                    summary={selectedCrossSeedTorrents.size > 0 ? t("detailsPanel.crossSeed.selectedSummary", { selected: formatCount(selectedCrossSeedTorrents.size), total: formatCount(matchingTorrents.length) }) : isLoadingMatches ? t("detailsPanel.crossSeed.loadingSummary", { count: matchingTorrents.length }) : t("detailsPanel.crossSeed.loadedSummary", { count: matchingTorrents.length })}
                  />
                  {isLoadingMatches && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
                </div>
              }
              footer={!matchesError && matchingTorrents.length > 0 && (
                <div className="flex gap-2">
                  <Button variant="outline" className="h-11 flex-1" onClick={selectedCrossSeedTorrents.size > 0 ? handleDeselectAllCrossSeed : handleSelectAllCrossSeed}>
                    {selectedCrossSeedTorrents.size > 0 ? t("detailsPanel.deselectAll") : t("detailsPanel.selectAll")}
                  </Button>
                  <Button variant="destructive" className="h-11 flex-1" disabled={selectedCrossSeedTorrents.size === 0} onClick={() => setShowDeleteCrossSeedDialog(true)}>
                    <Trash2 className="mr-2 size-4" />
                    {t("detailsPanel.crossSeed.deleteMatches", { count: selectedCrossSeedTorrents.size })}
                  </Button>
                </div>
              )}
            >
              {matchesError ? (
                <div className="flex h-32 items-center justify-center text-sm text-destructive">{t("crossSeedTable.loadFailed")}</div>
              ) : matchingTorrents.length > 0 ? (
                <div className="p-4">
                  <div className="divide-y rounded-lg border bg-card/50">
                    {matchingTorrents.map((match) => {
                      const matchName = incognito.torrentName(match)
                      const progressPercent = match.progress * 100
                      const torrentKey = `${match.instanceId}-${match.hash}`
                      const isSelected = selectedCrossSeedTorrents.has(torrentKey)
                      const status = getStatusBadgeProps(match, true, t)
                      let trackerHostname: string
                      try {
                        trackerHostname = new URL(match.tracker).hostname
                      } catch {
                        trackerHostname = match.tracker
                      }
                      const shownProgress = Math.floor(progressPercent * 10) / 10
                      return (
                        <div
                          key={torrentKey}
                          className={cn("flex cursor-pointer select-none items-center gap-3 py-2.5 pl-3 pr-1", isSelected && "bg-primary/5")}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest("[role=\"checkbox\"]")) return
                            handleToggleCrossSeedSelection(torrentKey)
                          }}
                        >
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => handleToggleCrossSeedSelection(torrentKey)}
                            aria-label={t("detailsPanel.crossSeed.selectTorrent", { name: matchName })}
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-start gap-2">
                              <p className="line-clamp-2 min-w-0 flex-1 break-words text-sm font-medium leading-snug">{breakableName(matchName)}</p>
                              <Badge variant={status.variant} className={cn("h-5 shrink-0 px-1.5", status.className)}>{status.label}</Badge>
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {[match.instanceName, getMatchTypeLabel(match.matchType, t).label, incognito.tracker(trackerHostname)].filter(Boolean).join(" · ")}
                            </p>
                            <p className={cn("text-xs tabular-nums", progressPercent === 100 ? "text-success" : "text-muted-foreground")}>
                              {formatPercent(shownProgress, shownProgress % 1 === 0 ? 0 : 1)} · {formatBytes(match.size)}
                            </p>
                          </div>
                          {onNavigateToTorrent && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-11 shrink-0 text-muted-foreground"
                              onClick={(e) => {
                                e.stopPropagation()
                                onNavigateToTorrent(match.instanceId, match.hash)
                              }}
                              aria-label={t("detailsPanel.crossSeed.openTorrent", { name: matchName })}
                            >
                              <ChevronRight className="size-5" />
                            </Button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : isLoadingMatches ? spinner : empty(t("crossSeedTable.noMatches"))}
            </MobilePane>
          </TabsContent>

          <TabsList className="grid h-auto w-full shrink-0 grid-cols-5 rounded-none border-t bg-background p-0 pb-[env(safe-area-inset-bottom)] [&>.absolute]:hidden">
            {MOBILE_SECTIONS.map(({ value, icon: Icon, labelKey }) => (
              <TabsTrigger
                key={value}
                value={value}
                onPointerDown={value === "content" || value === "peers" ? () => prefetchTab(value) : undefined}
                className="h-14 flex-col gap-1 rounded-none border-0 px-0 text-xs text-muted-foreground shadow-none focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-0 data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent"
              >
                <span className="relative">
                  <Icon className="size-5" />
                  <TabCount count={mobileCounts[value]} className="absolute -top-1.5 left-3.5" />
                  {value === "trackers" && <TrackerHealthMark health={trackerHealth} className="absolute -top-0.5 -left-0.5" />}
                </span>
                <span className="w-full truncate">{t(labelKey)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {dialogs}
      </div>
    )
  }

  return (
    <div {...themeArea("details-panel")} className="h-full flex flex-col">
      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex-1 flex flex-col overflow-hidden">
        <div className="border-b flex items-center">
          <div className="flex-1 overflow-x-auto scroll-smooth">
            <TabsList className="w-full justify-start rounded-none h-8 bg-background px-4 sm:px-2 flex-nowrap overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
              <TabsTrigger value="general" className="text-xs shrink-0">
                {t("detailsPanel.tabs.general")}
              </TabsTrigger>
              <TabsTrigger value="trackers" className="text-xs shrink-0">
                {t("detailsPanel.tabs.trackers")}
                <TabCount count={tabCounts.trackers} />
                <TrackerHealthMark health={trackerHealth} />
              </TabsTrigger>
              <TabsTrigger value="peers" className="text-xs shrink-0" onPointerEnter={() => prefetchTab("peers")} onFocus={() => prefetchTab("peers")}>
                {t("detailsPanel.tabs.peers")}
                <TabCount count={tabCounts.peers} />
              </TabsTrigger>
              <TabsTrigger value="content" className="text-xs shrink-0" onPointerEnter={() => prefetchTab("content")} onFocus={() => prefetchTab("content")}>
                {t("detailsPanel.tabs.content")}
                <TabCount count={tabCounts.content} />
              </TabsTrigger>
              <TabsTrigger value="crossseed" className="text-xs shrink-0">
                {t("detailsPanel.tabs.crossSeed")}
                <TabCount count={tabCounts.crossseed} />
              </TabsTrigger>
              {hasWebseeds && (
                <TabsTrigger value="webseeds" className="text-xs shrink-0">
                  {t("detailsPanel.tabs.httpSources")}
                  <TabCount count={tabCounts.webseeds} />
                </TabsTrigger>
              )}
            </TabsList>
          </div>
          {onClose && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-10 shrink-0 rounded-none"
              onClick={onClose}
              aria-label={t("detailsPanel.closePanel")}
            >
              <X className="h-3 w-3" />
            </Button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          <TabsContent value="general" className="m-0 h-full">
            <GeneralTabHorizontal
              instanceId={instanceId}
              torrent={displayTorrent}
              properties={properties}
              pending={propertiesPending}
              commentPending={commentPending}
              createdByPending={createdByPending}
              error={general.error}
              onRetry={general.retry}
              speedUnit={speedUnit}
              downloadLimit={properties.dl_limit}
              uploadLimit={properties.up_limit}
              tempPathEnabled={tempPathEnabled}
              infohashV1={resolvedInfohashV1 ?? ""}
              infohashV2={resolvedInfohashV2}
              queueingEnabled={queueLimits.enabled}
              reannounceIn={reannounceIn}
            />
          </TabsContent>

          <TabsContent value="trackers" className="m-0 h-full">
            {trackersTab.error && !trackers ? <LoadFailed onRetry={trackersTab.retry} /> : (
              <TrackersTable
                trackers={trackers}
                loading={loadingTrackers}
                onEditTracker={handleEditTrackerClick}
                supportsTrackerEditing={supportsTrackerEditing}
              />
            )}
          </TabsContent>

          <TabsContent value="peers" className="m-0 h-full">
            <div className="h-full flex flex-col">
              <div className="flex items-center justify-between px-3 py-1.5 border-b text-xs">
                <span className="text-muted-foreground">
                  {t("detailsPanel.counts.connectedPeers", { count: shownPeerCount })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 text-xs"
                  onClick={() => setShowAddPeersDialog(true)}
                >
                  <UserPlus className="h-3 w-3 mr-1.5" />
                  {t("detailsPanel.addPeers.title")}
                </Button>
              </div>
              <div className="flex-1 overflow-hidden">
                {peersTab.error && !peersData ? <LoadFailed onRetry={peersTab.retry} /> : (
                  <PeersTable
                    peers={peersData?.sorted_peers}
                    loading={loadingPeers}
                    speedUnit={speedUnit}
                    showFlags={true}
                    onBanPeer={handleBanPeerClick}
                  />
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="webseeds" className="m-0 h-full">
            <WebSeedsTable
              webseeds={webseedsData}
              loading={loadingWebseeds}
            />
          </TabsContent>

          <TabsContent value="content" className="m-0 h-full flex flex-col overflow-hidden">
            {filesTab.error && !files ? <LoadFailed onRetry={filesTab.retry} /> : <TorrentFileTable
              files={files}
              loading={loadingFiles}
              emptyText={emptyFilesText}
              supportsFilePriority={supportsFilePriority}
              torrentHash={torrent.hash}
              savePath={properties.save_path}
              onToggleFile={handleToggleFileDownload}
              onToggleFileRange={handleToggleFileRange}
              onToggleFolder={handleToggleFolderDownload}
              onSetFilePriority={handleSetFilePriority}
              onSetFolderPriority={handleSetFolderPriority}
              onRenameFile={handleRenameFileClick}
              onRenameFolder={handleRenameFolderDialogOpen}
              onDownloadFile={canReadContent ? handleDownloadFile : undefined}
              onShowMediaInfo={canReadContent ? handleShowMediaInfo : undefined}
              discScans={discScans.runsByPath}
              onShowDiscReport={canReadContent ? handleShowDiscReport : undefined}
            />}
          </TabsContent>

          <TabsContent value="crossseed" className="m-0 h-full">
            <CrossSeedTable
              matches={matchingTorrents}
              loading={isLoadingMatches}
              loadFailed={!!matchesError}
              selectedTorrents={selectedCrossSeedTorrents}
              onToggleSelection={handleToggleCrossSeedSelection}
              onSelectAll={handleSelectAllCrossSeed}
              onDeselectAll={handleDeselectAllCrossSeed}
              onDeleteMatches={() => setShowDeleteCrossSeedDialog(true)}
              onDeleteCurrent={() => setShowDeleteCurrentDialog(true)}
              instanceById={instanceById}
              onNavigateToTorrent={onNavigateToTorrent}
            />
          </TabsContent>
        </div>
      </Tabs>
      {dialogs}
    </div>
  )
});
