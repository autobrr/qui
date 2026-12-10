/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { api } from "@/lib/api"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { dropTorrentEdit, settleTorrentEdit } from "@/lib/pending-torrent-edits"
import { describeScheduledDeleteTerms, scheduledDeleteRow, type DeleteLaterTerms } from "@/lib/scheduled-delete"
import { scheduleTorrentListRefetches } from "./bulk-action-requests"
import type { DeleteRequest } from "./bulk-action-state"

interface SchedulePlan {
  requests: (DeleteRequest & { editId: number })[]
  terms: DeleteLaterTerms
  deleteFiles: boolean
}

export function useScheduleDelete() {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()

  const { mutate } = useMutation({
    mutationFn: async ({ requests, terms, deleteFiles }: SchedulePlan) => {
      const unsettled = new Set(requests.map(request => request.editId))
      const description = describeScheduledDeleteTerms(t, scheduledDeleteRow(terms, deleteFiles))
      try {
        for (const { scope, body, count, editId } of requests) {
          try {
            await api.bulkAction(scope, body)
          } catch (error) {
            const reason = (error instanceof Error && error.message) || t("actionToasts.unexpectedError")
            if (scope === ALL_INSTANCES_ID) {
              await queryClient.refetchQueries({ queryKey: ["torrents-list"], exact: false, type: "active" })
              toast.error(t("scheduledDelete.partlyFailed"), { description: `${reason} ${t("scheduledDelete.clockMarksScheduled")}` })
            } else {
              toast.error(t("scheduledDelete.failed", { count: Math.max(1, count) }), { description: reason })
            }
            throw error
          }
          unsettled.delete(editId)
          settleTorrentEdit(editId)
          toast.success(t("scheduledDelete.scheduled", { count: Math.max(1, count) }), { description })
        }
      } finally {
        unsettled.forEach(dropTorrentEdit)
        scheduleTorrentListRefetches(queryClient, 1000)
      }
    },
  })

  return mutate
}
