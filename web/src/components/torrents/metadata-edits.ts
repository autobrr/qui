/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InstanceMetadata } from "@/hooks/useInstanceMetadata"
import { patchCache } from "@/lib/optimistic"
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
  const { mutate } = useMutation({
    mutationFn: send,
    onMutate: (variables: V) => patchCache<InstanceMetadata>(queryClient, instanceMetadataKey(instanceId), patch(variables)),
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
  return mutate
}
