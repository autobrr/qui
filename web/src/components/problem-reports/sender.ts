/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { isReportsOff, refreshWhenReportsOff } from "@/components/problem-reports/reports-off"
import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import type { ProblemReportProvider, ProblemReportSender } from "@/types"

export const SENDER_KEY = ["problem-reports", "sender"]
const SIGN_IN_KEY = ["problem-reports", "sign-in"]
const SIGN_IN_POLL_MS = 2000
const POPUP_FEATURES = "popup,width=520,height=720"

export type SignInView =
  | { phase: "idle" }
  | { phase: "waiting"; provider: ProblemReportProvider }
  | { phase: "refused"; reason: string | undefined }
  | { phase: "expired" }
  | { phase: "popupBlocked" }
  | { phase: "failed"; error: Error }

export interface SenderControls {
  sender: ProblemReportSender | undefined
  signIn: SignInView
  startSignIn: (provider: ProblemReportProvider) => void
  signOut: () => void
}

class PopupBlockedError extends Error {}

export function senderKey(sender: ProblemReportSender): string {
  return sender.anonymous ? "anonymous" : `${sender.provider}:${sender.name}`
}

export function useSender(enabled = true): SenderControls {
  const { t } = useTranslation("common")
  const queryClient = useQueryClient()
  const [watched, setWatched] = useState<ProblemReportProvider | null>(null)
  const latestStart = useRef<AbortController | null>(null)
  const infoSaysOff = useQuery({ ...applicationInfoQuery, enabled: false }).data?.problemReports === false

  const senderQuery = useQuery({
    queryKey: SENDER_KEY,
    queryFn: () => api.getProblemReportSender(),
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  })
  const startMutation = useMutation({
    mutationFn: async ({ provider, popup, start }: { provider: ProblemReportProvider; popup: Window | null; start: AbortController }) => {
      if (!popup) throw new PopupBlockedError()
      try {
        const { url } = await api.startProblemReportSignIn(provider)
        start.signal.throwIfAborted()
        popup.opener = null
        popup.location.href = url
      } catch (error) {
        popup.close()
        throw error
      }
    },
    onMutate: ({ popup, start }) => {
      if (!popup) return
      latestStart.current?.abort()
      latestStart.current = start
      setWatched(null)
      queryClient.removeQueries({ queryKey: SIGN_IN_KEY })
    },
    onSuccess: (_data, { provider }) => setWatched(provider),
    onError: (error) => refreshWhenReportsOff(queryClient, error),
  })
  const stateQuery = useQuery({
    queryKey: SIGN_IN_KEY,
    queryFn: async () => {
      let state
      try {
        state = await api.getProblemReportSignInState()
      } catch (error) {
        refreshWhenReportsOff(queryClient, error)
        throw error
      }
      if (state.state === "done") await queryClient.invalidateQueries({ queryKey: SENDER_KEY })
      return state
    },
    enabled: enabled && watched !== null && !infoSaysOff,
    retry: (failures, error) => !isReportsOff(error) && failures < 3,
    refetchInterval: (query) => {
      if (isReportsOff(query.state.error)) return false
      return query.state.data === undefined || query.state.data.state === "pending" ? SIGN_IN_POLL_MS : false
    },
    gcTime: 0,
  })
  const signOutMutation = useMutation({
    mutationFn: () => api.signOutOfProblemReports(),
    onMutate: () => {
      latestStart.current?.abort()
      setWatched(null)
      startMutation.reset()
      return patchCache<ProblemReportSender>(queryClient, SENDER_KEY, () => ({ anonymous: true }))
    },
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey: SENDER_KEY })
      queryClient.setQueryData<ProblemReportSender>(SENDER_KEY, { anonymous: true })
    },
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(t("problemReports.sender.errors.signOutFailed", { message: error.message }))
    },
  })

  return {
    sender: senderQuery.data,
    signIn: signInView(),
    startSignIn: (provider) => startMutation.mutate({ provider, popup: window.open("", "_blank", POPUP_FEATURES), start: new AbortController() }),
    signOut: () => signOutMutation.mutate(),
  }

  function signInView(): SignInView {
    if (startMutation.isPending) return { phase: "waiting", provider: startMutation.variables.provider }
    if (startMutation.error instanceof PopupBlockedError) return { phase: "popupBlocked" }
    if (startMutation.isError) return { phase: "failed", error: startMutation.error }
    if (watched === null || infoSaysOff || isReportsOff(stateQuery.error)) return { phase: "idle" }
    const state = stateQuery.data
    if (state === undefined || state.state === "pending") return { phase: "waiting", provider: watched }
    if (state.state === "refused") return { phase: "refused", reason: state.reason }
    if (state.state === "expired") return { phase: "expired" }
    return { phase: "idle" }
  }
}
