/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InstanceMetadata } from "@/hooks/useInstanceMetadata"
import { sortTags } from "@/lib/tag-editor"
import type { Category } from "@/types"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

type MetadataPatch = (metadata: InstanceMetadata) => InstanceMetadata

export const instanceMetadataKey = (instanceId: number) => ["instance-metadata", instanceId] as const

export function withTags(tags: readonly string[]): MetadataPatch {
  return metadata => ({ ...metadata, tags: sortTags(new Set([...metadata.tags, ...tags])) })
}

export function withoutTags(tags: readonly string[]): MetadataPatch {
  const gone = new Set(tags)
  return metadata => ({ ...metadata, tags: metadata.tags.filter(tag => !gone.has(tag)) })
}

export function withCategory(category: Category): MetadataPatch {
  return metadata => ({ ...metadata, categories: { ...metadata.categories, [category.name]: category } })
}

export function withoutCategories(names: readonly string[]): MetadataPatch {
  const gone = new Set(names)
  return metadata => ({
    ...metadata,
    categories: Object.fromEntries(Object.entries(metadata.categories).filter(([name]) => !gone.has(name))),
  })
}

function undoEdit(before: InstanceMetadata, after: InstanceMetadata): MetadataPatch {
  const added = after.tags.filter(tag => !before.tags.includes(tag))
  const removed = before.tags.filter(tag => !after.tags.includes(tag))
  const touched = Object.keys({ ...before.categories, ...after.categories }).filter(name => before.categories[name] !== after.categories[name])
  const restored = touched.flatMap(name => name in before.categories ? [before.categories[name]] : [])
  return metadata => {
    const tags = removed.length > 0 ? withTags(removed)(withoutTags(added)(metadata)) : withoutTags(added)(metadata)
    return restored.reduce((current, category) => withCategory(category)(current), withoutCategories(touched)(tags))
  }
}

interface MetadataEdit<V> {
  instanceId: number
  send: (variables: V) => Promise<unknown>
  patch: (variables: V) => MetadataPatch
  succeeded: (variables: V) => string
  failed: string
}

export function useMetadataEdit<V>({ instanceId, send, patch, succeeded, failed }: MetadataEdit<V>) {
  const { t } = useTranslation("torrents")
  const queryClient = useQueryClient()
  const { mutate, mutateAsync } = useMutation({
    mutationFn: send,
    onMutate: async (variables: V) => {
      const key = instanceMetadataKey(instanceId)
      await queryClient.cancelQueries({ queryKey: key, exact: true })
      const before = queryClient.getQueryData<InstanceMetadata>(key)
      if (before === undefined) return undefined
      const after = patch(variables)(before)
      queryClient.setQueryData(key, after)
      const undo = undoEdit(before, after)
      return () => queryClient.setQueryData<InstanceMetadata>(key, current => current && undo(current))
    },
    onSuccess: (_data, variables) => {
      toast.success(succeeded(variables))
    },
    onError: (error: Error, variables, rollback) => {
      rollback?.()
      toast.error(failed, {
        description: error.message,
        action: { label: t("actionToasts.tryAgain"), onClick: () => mutate(variables) },
      })
    },
  })
  return { mutate, mutateAsync }
}
