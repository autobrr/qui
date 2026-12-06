/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { api } from "@/lib/api"
import { useBootDeferred } from "@/lib/boot-defer"
import { patchCache } from "@/lib/optimistic"
import type { SystemNotice } from "@/types"

export const systemNoticesQueryKey = ["system-notices"]

const noNotices: SystemNotice[] = []

export function useSystemNoticesQuery() {
  const deferred = useBootDeferred()
  return useQuery({
    queryKey: systemNoticesQueryKey,
    queryFn: () => api.getSystemNotices(),
    enabled: deferred,
    refetchInterval: 60 * 1000,
  })
}

export function useSystemNotices(): SystemNotice[] {
  return useSystemNoticesQuery().data ?? noNotices
}

export function useOpenSystemNotice(notices: SystemNotice[]) {
  const [openKind, setOpenKind] = useState<string>()
  const [menuButton, setMenuButton] = useState<HTMLElement | null>(null)
  const notice = notices.find((candidate) => candidate.kind === openKind)
  if (openKind !== undefined && notice === undefined) {
    setOpenKind(undefined)
  }
  return {
    notice,
    menuButton,
    open: (kind: string, opener: HTMLElement | null) => {
      setOpenKind(kind)
      setMenuButton(opener)
    },
    close: () => setOpenKind(undefined),
  }
}

export function useDismissSystemNotice() {
  const { t } = useTranslation("common")
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (kind: string) => api.dismissSystemNotice(kind),
    onMutate: (kind) => patchCache<SystemNotice[]>(queryClient, systemNoticesQueryKey, (notices) => notices.filter((notice) => notice.kind !== kind)),
    onError: (error, _kind, rollback) => {
      rollback?.()
      toast.error(t("systemNotice.dismissFailed"), { description: error.message })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: systemNoticesQueryKey }),
  })
}
