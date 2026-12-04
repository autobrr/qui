/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useEffect, useState } from "react"
import { skipToken, useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import { RSSEventSource, type FeedsUpdatePayload } from "@/lib/rss-events"
import { addFolder, applyMarks, isMarkRequest, markRead, moveItem, removeItem, updateFeeds } from "@/lib/rss-tree"
import type {
  AddRSSFeedRequest,
  AddRSSFolderRequest,
  MoveRSSItemRequest,
  RemoveRSSItemRequest,
  RefreshRSSItemRequest,
  MarkRSSAsReadRequest,
  RSSAutoDownloadRule,
  RSSItems,
  RSSRules,
  SetRSSRuleRequest,
  SetRSSFeedURLRequest
} from "@/types"

export const rssKeys = {
  all: ["rss"] as const,
  feeds: (instanceId: number) => [...rssKeys.all, "feeds", instanceId] as const,
  rules: (instanceId: number) => [...rssKeys.all, "rules", instanceId] as const,
  matching: (instanceId: number, ruleName: string) =>
    [...rssKeys.all, "matching", instanceId, ruleName] as const,
  draftMatching: (instanceId: number, draft: RuleDraft | undefined) =>
    [...rssKeys.all, "draftMatching", instanceId, draft] as const,
  markRead: (instanceId: number) => [...rssKeys.all, "markRead", instanceId] as const,
  setRule: (instanceId: number) => [...rssKeys.all, "setRule", instanceId] as const,
}

export const rssFeedsQuery = (instanceId: number) => ({
  queryKey: rssKeys.feeds(instanceId),
  queryFn: () => api.getRSSItems(instanceId, true),
  staleTime: Infinity,
  gcTime: Infinity,
})

export const rssRulesQuery = (instanceId: number) => ({
  queryKey: rssKeys.rules(instanceId),
  queryFn: () => api.getRSSRules(instanceId),
  staleTime: 30_000,
})

export const rssMatchingQuery = (instanceId: number, ruleName: string) => ({
  queryKey: rssKeys.matching(instanceId, ruleName),
  queryFn: () => api.getRSSMatchingArticles(instanceId, ruleName),
  staleTime: 5_000,
})

export type RSSStreamStatus = "disabled" | "connecting" | "live" | "reconnecting" | "disconnected"

export function pendingMarks(queryClient: QueryClient, instanceId: number): MarkRSSAsReadRequest[] {
  return queryClient.getMutationCache()
    .findAll({ mutationKey: rssKeys.markRead(instanceId), status: "pending" })
    .map((mutation) => mutation.state.variables)
    .filter(isMarkRequest)
}

export function useRSSFeeds(instanceId: number, options?: { enabled?: boolean }) {
  const { t } = useTranslation("rss")
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0
  const queryClient = useQueryClient()
  const [sseStatus, setSseStatus] = useState<RSSStreamStatus>("disabled")
  const [sseReconnectAttempt, setSseReconnectAttempt] = useState(0)
  const [generation, setGeneration] = useState(0)

  const handleFeedsUpdate = useCallback(
    (data: FeedsUpdatePayload) => {
      if (data.instanceId === instanceId) {
        queryClient.setQueryData(rssKeys.feeds(instanceId), applyMarks(data.items, pendingMarks(queryClient, instanceId)))
      }
    },
    [instanceId, queryClient]
  )

  useEffect(() => {
    if (!shouldEnable) {
      setSseStatus("disabled")
      setSseReconnectAttempt(0)
      return
    }

    const eventSource = new RSSEventSource(instanceId, {
      onFeedsUpdate: handleFeedsUpdate,
      onConnected: () => {
        setSseStatus("live")
        setSseReconnectAttempt(0)
      },
      onDisconnected: () => {
        setSseStatus("disconnected")
      },
      onError: () => {
        setSseStatus("reconnecting")
      },
      onReconnecting: ({ attempt }) => {
        setSseStatus("reconnecting")
        setSseReconnectAttempt(attempt)
      },
      onMaxReconnectAttempts: () => {
        setSseStatus("disconnected")
        toast.error(t("toast.liveRssDisconnected"))
      },
    })

    setSseStatus("connecting")
    eventSource.connect()

    return () => {
      eventSource.disconnect()
      setSseStatus("disabled")
      setSseReconnectAttempt(0)
    }
  }, [instanceId, shouldEnable, handleFeedsUpdate, generation, t])

  const query = useQuery({
    ...rssFeedsQuery(instanceId),
    enabled: shouldEnable,
  })

  const reconnect = () => {
    setGeneration((current) => current + 1)
    void queryClient.invalidateQueries({ queryKey: rssKeys.feeds(instanceId) })
  }

  return {
    ...query,
    sseStatus,
    sseReconnectAttempt,
    reconnect,
  }
}

export function useRSSRules(instanceId: number, options?: { enabled?: boolean }) {
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0

  return useQuery({
    ...rssRulesQuery(instanceId),
    enabled: shouldEnable,
  })
}

export function useRSSMatchingArticles(
  instanceId: number,
  ruleName: string,
  options?: { enabled?: boolean }
) {
  const shouldEnable = (options?.enabled ?? true) && instanceId > 0 && !!ruleName

  return useQuery({
    ...rssMatchingQuery(instanceId, ruleName),
    enabled: shouldEnable,
  })
}

export interface RuleDraft {
  rule: RSSAutoDownloadRule
  run: number
}

export function useRSSDraftMatchingArticles(instanceId: number, draft: RuleDraft | undefined) {
  return useQuery({
    queryKey: rssKeys.draftMatching(instanceId, draft),
    queryFn: draft ? () => api.previewRSSRule(instanceId, draft.rule) : skipToken,
    retry: false,
    staleTime: Infinity,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

function useFeedsEdit<V>(instanceId: number, mutationFn: (variables: V) => Promise<unknown>, edit: (items: RSSItems, variables: V) => RSSItems) {
  const queryClient = useQueryClient()
  const key = rssKeys.feeds(instanceId)

  return useMutation({
    mutationFn,
    onMutate: (variables: V) => patchCache<RSSItems>(queryClient, key, (items) => edit(items, variables)),
    onError: (_error, _variables, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  })
}

export function useAddRSSFeed(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: AddRSSFeedRequest) => api.addRSSFeed(instanceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rssKeys.feeds(instanceId) })
    },
  })
}

export function useAddRSSFolder(instanceId: number) {
  return useFeedsEdit(instanceId, (data: AddRSSFolderRequest) => api.addRSSFolder(instanceId, data), (items, data) => addFolder(items, data.path))
}

export function useRemoveRSSItem(instanceId: number) {
  return useFeedsEdit(instanceId, (data: RemoveRSSItemRequest) => api.removeRSSItem(instanceId, data), (items, data) => removeItem(items, data.path))
}

export function useMoveRSSItem(instanceId: number) {
  return useFeedsEdit(
    instanceId,
    (data: MoveRSSItemRequest) => api.moveRSSItem(instanceId, data),
    (items, data) => moveItem(items, data.itemPath, data.destPath ?? "")
  )
}

export function useSetRSSFeedURL(instanceId: number) {
  return useFeedsEdit(
    instanceId,
    (data: SetRSSFeedURLRequest) => api.setRSSFeedURL(instanceId, data),
    (items, data) => updateFeeds(items, data.path, (feed) => ({ ...feed, url: data.url }))
  )
}

export function useRefreshRSSFeed(instanceId: number) {
  const queryClient = useQueryClient()
  const key = rssKeys.feeds(instanceId)

  return useMutation({
    mutationFn: (data: RefreshRSSItemRequest) => api.refreshRSSItem(instanceId, data),
    onMutate: (data) => patchCache<RSSItems>(queryClient, key, (items) => updateFeeds(items, data.itemPath, (feed) => ({ ...feed, isLoading: true }))),
    onError: (_error, data) => queryClient.setQueryData<RSSItems>(key, (items) => items && updateFeeds(items, data.itemPath, (feed) => ({ ...feed, isLoading: false }))),
    onSuccess: () => {
      setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: key })
      }, 1000)
    },
  })
}

export function useMarkRSSAsRead(instanceId: number) {
  const queryClient = useQueryClient()
  const key = rssKeys.feeds(instanceId)
  const mutationKey = rssKeys.markRead(instanceId)

  return useMutation({
    mutationKey,
    mutationFn: (data: MarkRSSAsReadRequest) => api.markRSSAsRead(instanceId, data),
    onMutate: (data) => patchCache<RSSItems>(queryClient, key, (items) => markRead(items, data)),
    onError: (_error, _data, rollback) => rollback?.(),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey: key })
      }
    },
  })
}

export function useSetRSSRule(instanceId: number) {
  const queryClient = useQueryClient()
  const key = rssKeys.rules(instanceId)

  return useMutation({
    mutationKey: rssKeys.setRule(instanceId),
    mutationFn: (data: SetRSSRuleRequest) => api.setRSSRule(instanceId, data),
    onMutate: (data) => patchCache<RSSRules>(queryClient, key, (rules) => ({ ...rules, [data.name]: data.rule })),
    onError: (_error, _data, rollback) => rollback?.(),
    onSettled: (_result, _error, data) => Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      queryClient.invalidateQueries({ queryKey: rssKeys.matching(instanceId, data.name) }),
    ]),
  })
}

export function usePendingRuleNames(instanceId: number): ReadonlySet<string> {
  const names = useMutationState({
    filters: { mutationKey: rssKeys.setRule(instanceId), status: "pending" },
    select: (mutation) => {
      const variables = mutation.state.variables
      return typeof variables === "object" && variables !== null && "name" in variables && typeof variables.name === "string" ? variables.name : ""
    },
  })
  return new Set(names)
}

export function useRemoveRSSRule(instanceId: number) {
  const queryClient = useQueryClient()
  const key = rssKeys.rules(instanceId)

  return useMutation({
    mutationFn: (ruleName: string) => api.removeRSSRule(instanceId, ruleName),
    onMutate: (ruleName) => patchCache<RSSRules>(queryClient, key, (rules) => {
      const next = { ...rules }
      delete next[ruleName]
      return next
    }),
    onError: (_error, _ruleName, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  })
}

export function useReprocessRSSRules(instanceId: number) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => api.reprocessRSSRules(instanceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rssKeys.feeds(instanceId) })
    },
  })
}
