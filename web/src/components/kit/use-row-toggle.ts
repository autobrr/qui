/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQueryClient, type MutationKey, type QueryKey } from "@tanstack/react-query"
import { toast } from "sonner"

import { patchCache } from "@/lib/optimistic"

import type { ResourceRow } from "./ResourceList"
import { usePendingIds } from "./use-pending-ids"

interface RowToggleOptions<Row extends { id: number }, Result> {
  listKey: QueryKey
  mutationKey: MutationKey
  checked: (row: Row) => boolean
  patch: (row: Row, checked: boolean) => Row
  mutationFn: (row: Row, checked: boolean) => Promise<Result>
  failedText: string
  onSuccess?: (result: Result, row: Row) => void
}

interface RowToggleVariables<Row> {
  id: number
  row: Row
  checked: boolean
}

export interface RowToggle<Row> {
  enabled: (row: Row) => NonNullable<ResourceRow["enabled"]>
  pending: ReadonlySet<number>
}

export function useRowToggle<Row extends { id: number }, Result = unknown>({
  listKey,
  mutationKey,
  checked,
  patch,
  mutationFn,
  failedText,
  onSuccess,
}: RowToggleOptions<Row, Result>): RowToggle<Row> {
  const queryClient = useQueryClient()
  const replaceRow = (id: number, next: (row: Row) => Row) =>
    patchCache<Row[]>(queryClient, listKey, (rows) => rows.map((row) => row.id === id ? next(row) : row))

  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ row, checked: next }: RowToggleVariables<Row>) => mutationFn(row, next),
    onMutate: ({ id, checked: next }) => replaceRow(id, (row) => patch(row, next)),
    onSuccess: (result, { row }) => onSuccess?.(result, row),
    onError: async (error, { id, row }) => {
      await replaceRow(id, () => row)
      toast.error(failedText, { description: error instanceof Error && error.message ? error.message : undefined })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: listKey }),
  })
  const pending = usePendingIds(mutationKey)

  return {
    pending,
    enabled: (row) => ({
      checked: checked(row),
      pending: pending.has(row.id),
      onCheckedChange: (next) => {
        if (!pending.has(row.id)) mutation.mutate({ id: row.id, row, checked: next })
      },
    }),
  }
}
