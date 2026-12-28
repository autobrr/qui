/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { patchCache, type Rollback } from "@/lib/optimistic"
import { beginTorrentEdit, dropTorrentEdit, settleTorrentEdit } from "@/lib/pending-torrent-edits"
import type { TorrentFile, TorrentTracker } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { withEditedTracker, withFilePriority, withRenamedFile, withRenamedFolder } from "./optimistic-edits"

export const RENAME_APPLY_DELAY_MS = 500

export interface FilePriorityEdit {
  hash: string
  indices: number[]
  priority: number
}

export interface PathRename {
  hash: string
  oldPath: string
  newPath: string
}

export type SendBulkAction = (scope: number, body: Parameters<typeof api.bulkAction>[1]) => Promise<unknown>

export interface TrackerEdit {
  hash: string
  oldURL: string
  newURL: string
}

const NO_PENDING_FILES: ReadonlySet<number> = new Set()

const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

export function useDetailEdits(instanceId: number, sendBulkAction: SendBulkAction) {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()
  const [pendingFiles, setPendingFiles] = useState<ReadonlyMap<string, ReadonlySet<number>>>(() => new Map())
  const filesKey = (hash: string) => ["torrent-files", instanceId, hash]
  const trackersKey = (hash: string) => ["torrent-trackers", instanceId, hash]
  const refreshFiles = (hash: string) => void queryClient.invalidateQueries({ queryKey: filesKey(hash) })
  const refreshTrackers = (hash: string) => void queryClient.invalidateQueries({ queryKey: trackersKey(hash) })
  const refreshFilesAfterRename = (hash: string) => setTimeout(() => refreshFiles(hash), RENAME_APPLY_DELAY_MS)
  const markPending = (hash: string, indices: readonly number[], pending: boolean) => setPendingFiles(previous => {
    const files = new Set(previous.get(hash))
    indices.forEach(index => pending ? files.add(index) : files.delete(index))
    const next = new Map(previous)
    if (files.size > 0) next.set(hash, files)
    else next.delete(hash)
    return next
  })
  const pendingFileIndices = (hash: string | undefined): ReadonlySet<number> => (hash === undefined ? undefined : pendingFiles.get(hash)) ?? NO_PENDING_FILES

  const setFilePriority = useMutation<void, unknown, FilePriorityEdit, Rollback>({
    mutationFn: ({ hash, indices, priority }) => api.setTorrentFilePriority(instanceId, hash, indices, priority),
    onMutate: ({ hash, indices, priority }) => {
      markPending(hash, indices, true)
      return patchCache<TorrentFile[]>(queryClient, filesKey(hash), files => withFilePriority(files, indices, priority))
    },
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(errorText(error, t("details.failedToUpdatePriorities")))
    },
    onSettled: (_data, _error, { hash, indices }) => {
      markPending(hash, indices, false)
      refreshFiles(hash)
    },
  })

  const renameFile = useMutation<void, unknown, PathRename, Rollback>({
    mutationFn: ({ hash, oldPath, newPath }) => api.renameTorrentFile(instanceId, hash, oldPath, newPath),
    onMutate: ({ hash, oldPath, newPath }) => patchCache<TorrentFile[]>(queryClient, filesKey(hash), files => withRenamedFile(files, oldPath, newPath)),
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(errorText(error, t("details.failedToRenameFile")))
    },
    onSettled: (_data, _error, { hash }) => refreshFilesAfterRename(hash),
  })

  const renameFolder = useMutation<void, unknown, PathRename, Rollback>({
    mutationFn: ({ hash, oldPath, newPath }) => api.renameTorrentFolder(instanceId, hash, oldPath, newPath),
    onMutate: ({ hash, oldPath, newPath }) => patchCache<TorrentFile[]>(queryClient, filesKey(hash), files => withRenamedFolder(files, oldPath, newPath)),
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(errorText(error, t("details.failedToRenameFolder")))
    },
    onSettled: (_data, _error, { hash }) => refreshFilesAfterRename(hash),
  })

  const editTracker = useMutation<void, unknown, TrackerEdit, { previous?: TorrentTracker; editId: number }>({
    mutationFn: async ({ hash, oldURL, newURL }) => {
      await sendBulkAction(instanceId, { hashes: [hash], action: "editTrackers", trackerOldURL: oldURL, trackerNewURL: newURL })
    },
    onMutate: async ({ hash, oldURL, newURL }) => {
      const editId = beginTorrentEdit([{ instanceId, hash }], { kind: "patch", patch: row => row.tracker === oldURL ? { tracker: newURL } : {} })
      let previous: TorrentTracker | undefined
      await patchCache<TorrentTracker[]>(queryClient, trackersKey(hash), trackers => {
        if (trackers.some(tracker => tracker.url === newURL)) return trackers
        previous = trackers.find(tracker => tracker.url === oldURL)
        return withEditedTracker(trackers, oldURL, newURL)
      })
      return { editId, previous }
    },
    onSuccess: (_data, _variables, context) => settleTorrentEdit(context.editId),
    onError: (error, { hash, newURL }, context) => {
      const previous = context?.previous
      if (previous) queryClient.setQueryData<TorrentTracker[]>(trackersKey(hash), trackers => trackers?.map(tracker => tracker.url === newURL ? previous : tracker))
      if (context) dropTorrentEdit(context.editId)
      toast.error(t("detailsPanel.toast.trackerUpdateFailed"), { description: errorText(error, t("detailsPanel.unknownError")) })
    },
    onSettled: (_data, _error, { hash }) => refreshTrackers(hash),
  })

  const removeTracker = useMutation({
    mutationFn: async ({ hash, url }: { hash: string; url: string }) => {
      await sendBulkAction(instanceId, { hashes: [hash], action: "removeTrackers", trackerURLs: url })
      await patchCache<TorrentTracker[]>(queryClient, trackersKey(hash), trackers => trackers.filter(tracker => tracker.url !== url))
    },
    onSuccess: (_data, { hash }) => refreshTrackers(hash),
    onError: () => toast.error(t("detailsPanel.toast.trackerRemovalFailed")),
  })

  return { pendingFileIndices, setFilePriority, renameFile, renameFolder, editTracker, removeTracker }
}
