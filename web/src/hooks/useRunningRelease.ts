/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { useBootDeferred } from "@/lib/boot-defer"
import type { RunningRelease } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

const runningReleaseKey = ["whats-new"]

export function useRunningRelease() {
  const deferred = useBootDeferred()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: runningReleaseKey,
    queryFn: () => api.getWhatsNew(),
    enabled: deferred,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 2 * 60 * 1000,
  })
  const dismiss = useMutation({
    mutationFn: () => api.dismissWhatsNewPrompt(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: runningReleaseKey })
      queryClient.setQueryData<RunningRelease | null>(runningReleaseKey, (release) => release && { ...release, prompt: false })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: runningReleaseKey }),
  })
  const release = query.data
  const prompt = release?.prompt === true
  const { mutate } = dismiss
  const dismissPrompt = useCallback(() => {
    if (prompt) mutate()
  }, [prompt, mutate])
  return { query, release, dismissPrompt }
}
