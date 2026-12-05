/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import type { useCrossSeedBlocklistActions } from "@/hooks/useCrossSeedBlocklistActions"
import { api } from "@/lib/api"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { dropTorrentEdit, settleTorrentEdit } from "@/lib/pending-torrent-edits"
import type { TorrentActionTarget } from "@/lib/torrent-action-targets"
import type { TorrentSelectionState } from "@/lib/torrent-selection"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { failedActionCount, getActionErrorMessage, removeDeletedTorrents, scheduleTorrentListRefetches, showSuccessToast } from "./bulk-action-requests"
import type { DeleteRequest } from "./bulk-action-state"

interface DeletePlan {
  instanceId: number
  block?: { hashes: string[]; targets: TorrentActionTarget[] }
  requests: (DeleteRequest & { editId: number })[]
  selection: TorrentSelectionState
}

type BlockCrossSeedHashes = ReturnType<typeof useCrossSeedBlocklistActions>["blockCrossSeedHashes"]

export function useBulkDelete(blockCrossSeedHashes: BlockCrossSeedHashes, hasActionTarget: () => boolean) {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()
  const { dispatch: dispatchSelection } = useTorrentSelectionContext()

  const { mutate } = useMutation({
    mutationFn: async ({ instanceId, block, requests, selection }: DeletePlan) => {
      const unsettled = new Set(requests.map(request => request.editId))
      let selectionIsStale = false
      try {
        if (block) {
          await blockCrossSeedHashes(block.hashes, block.targets)
        }
        for (const { scope, body, clientHashes, count, editId } of requests) {
          try {
            await api.bulkAction(scope, body)
          } catch (error) {
            toast.error(getActionErrorMessage(t, "delete", failedActionCount(body)), {
              description: (error instanceof Error && error.message) || t("actionToasts.unexpectedError"),
            })
            if (scope === ALL_INSTANCES_ID) {
              scheduleTorrentListRefetches(queryClient, body.deleteFiles ? 5000 : 2000)
              selectionIsStale = selectionIsStale || Boolean(body.selectAll)
            }
            throw error
          }
          selectionIsStale = true
          unsettled.delete(editId)
          settleTorrentEdit(editId, { kind: "remove" })
          removeDeletedTorrents(queryClient, instanceId, { ...body, clientHashes, clientCount: count })
          scheduleTorrentListRefetches(queryClient, body.deleteFiles ? 5000 : 2000)
          showSuccessToast(t, "delete", Math.max(1, count), body.deleteFiles)
        }
      } finally {
        unsettled.forEach(dropTorrentEdit)
        if (!selectionIsStale && !hasActionTarget()) dispatchSelection({ type: "restore", selection })
      }
    },
  })

  return mutate
}
