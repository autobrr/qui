/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { SwitchRow } from "@/components/kit/SwitchRow"
import { useProblemReportDraft } from "@/components/problem-reports/draft"
import { openSentProblemReports } from "@/components/problem-reports/open"
import { SENDER_KEY } from "@/components/problem-reports/sender"
import { SENT_REPORTS_KEY, useNotSent } from "@/components/problem-reports/sent-reports"
import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { Button } from "@/components/ui/button"
import { useExperimentalFeature } from "@/hooks/useExperimentalFeature"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import type { ApplicationInfo, ProblemReportSender } from "@/types"

const SWITCH_SAVE_KEY = ["problem-reports", "switch"] as const

export function ProblemReportsSetting() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const featureOn = useExperimentalFeature("problemReports")
  const info = useQuery(applicationInfoQuery).data
  const on = info?.problemReports === true
  const off = featureOn && info?.problemReports === false
  const saving = useIsMutating({ mutationKey: SWITCH_SAVE_KEY }) > 0
  const savedOff = off && !saving

  const sentQuery = useQuery({ queryKey: SENT_REPORTS_KEY, queryFn: () => api.getSentProblemReports(), enabled: savedOff, retry: false })
  const senderQuery = useQuery({ queryKey: SENDER_KEY, queryFn: () => api.getProblemReportSender(), enabled: savedOff, retry: false })
  const notSent = useNotSent(useProblemReportDraft())
  const switchMutation = useMutation({
    mutationKey: SWITCH_SAVE_KEY,
    mutationFn: (enabled: boolean) => api.setProblemReportsEnabled(enabled),
    onMutate: (enabled) => patchCache<ApplicationInfo>(queryClient, applicationInfoQuery.queryKey, (current) => ({ ...current, problemReports: enabled })),
    onError: (error, _enabled, rollback) => {
      rollback?.()
      toast.error(t("application.problemReports.saveFailed", { message: error.message }))
    },
    onSettled: () => queryClient.isMutating({ mutationKey: SWITCH_SAVE_KEY }) === 1
      ? queryClient.invalidateQueries({ queryKey: applicationInfoQuery.queryKey, exact: true })
      : undefined,
  })
  const signOutMutation = useMutation({
    mutationFn: () => api.signOutOfProblemReports(),
    onMutate: () => patchCache<ProblemReportSender>(queryClient, SENDER_KEY, () => ({ anonymous: true })),
    onError: (error, _variables, rollback) => {
      rollback?.()
      toast.error(t("common:problemReports.sender.errors.signOutFailed", { message: error.message }))
    },
  })

  if (!featureOn || info === undefined) return null

  const sentCount = (sentQuery.data?.reports.length ?? 0) + (notSent ? 1 : 0)
  const sender = senderQuery.data
  const signedIn = off && sender !== undefined && !sender.anonymous
  const showSent = off && sentCount > 0

  return (
    <div className="space-y-3">
      <SwitchRow
        label={t("application.problemReports.label")}
        description={on
          ? t("application.problemReports.onDescription")
          : signedIn
            ? t("application.problemReports.offDescriptionSignedIn", { name: sender.name, provider: t(`common:problemReports.sender.providers.${sender.provider}`) })
            : t("application.problemReports.offDescription")}
        checked={on}
        pending={saving}
        onCheckedChange={(enabled) => switchMutation.mutate(enabled)}
      />
      {(showSent || signedIn) && (
        <div className="flex flex-wrap gap-2 max-sm:*:h-10 max-sm:*:flex-1">
          {showSent && (
            <Button variant="outline" size="sm" onClick={openSentProblemReports}>
              {t("application.problemReports.sentReports", { count: sentCount })}
            </Button>
          )}
          {signedIn && (
            <Button variant="outline" size="sm" disabled={signOutMutation.isPending} onClick={() => signOutMutation.mutate()}>
              {t("common:problemReports.sender.signOut")}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
