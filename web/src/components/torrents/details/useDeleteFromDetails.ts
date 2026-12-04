/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { beginTorrentEdit, dropTorrentEdit, settleTorrentEdit } from "@/lib/pending-torrent-edits"
import type { TorrentActionTarget } from "@/lib/torrent-action-targets"
import type { LocalCrossSeedMatch } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { removeDeletedTorrents, scheduleTorrentListRefetches } from "../bulk-actions/bulk-action-requests"
import { groupHashesByInstance, matchKey, withoutMatches } from "./optimistic-edits"
import type { SendBulkAction } from "./useDetailEdits"

export interface DetailsDelete {
  targets: TorrentActionTarget[]
  deleteFiles: boolean
}

export function useDeleteFromDetails(instanceId: number, sourceHash: string | undefined, sendBulkAction: SendBulkAction) {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()

  return useMutation<void, unknown, DetailsDelete, number>({
    mutationFn: async ({ targets, deleteFiles }) => {
      await Promise.all(Array.from(groupHashesByInstance(targets), ([targetInstanceId, hashes]) =>
        sendBulkAction(targetInstanceId, { hashes, action: "delete", deleteFiles })
      ))
    },
    onMutate: ({ targets }) => beginTorrentEdit(targets, { kind: "busy" }),
    onSuccess: async (_data, { targets }, editId) => {
      settleTorrentEdit(editId, { kind: "remove" })
      for (const [targetInstanceId, hashes] of groupHashesByInstance(targets)) {
        removeDeletedTorrents(queryClient, targetInstanceId, { hashes })
      }
      const matchesKey = ["cross-seed-local-matches", instanceId, sourceHash]
      await queryClient.cancelQueries({ queryKey: matchesKey, exact: true })
      const deleted = new Set(targets.map(matchKey))
      queryClient.setQueryData<LocalCrossSeedMatch[]>(matchesKey, matches => matches && withoutMatches(matches, deleted))
    },
    onError: (error, _variables, editId) => {
      if (editId !== undefined) dropTorrentEdit(editId)
      toast.error(t("detailsPanel.toast.deleteFailed", {
        error: error instanceof Error ? error.message : t("detailsPanel.unknownError"),
      }))
    },
    onSettled: (_data, _error, { deleteFiles }) => scheduleTorrentListRefetches(queryClient, deleteFiles ? 5000 : 2000),
  })
}
