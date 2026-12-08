/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Section } from "@/components/kit/Section"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { useInstances } from "@/hooks/useInstances"
import { transferDefaultsQuery, transfersApi } from "@/lib/transfers-api"
import type { InstanceResponse } from "@/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { TransferForm } from "./TransferForm"
import { emptyTransferForm, transferDefaultsOf, transferFormOf, type TransferFormValue } from "./transfer-form-value"

export function TransferDefaultsForm() {
  const { t } = useTranslation("transfers")
  const query = useQuery({ ...transferDefaultsQuery, refetchOnMount: "always" })
  const { instances } = useInstances()

  if (!query.data || !query.isFetchedAfterMount || !instances) {
    return <Section title={t("settings.title")} description={t("settings.description")} queries={[query]} loadingShape="form" />
  }
  return <DefaultsSection saved={transferFormOf(query.data, instances)} instances={instances} />
}

function DefaultsSection({ saved, instances }: { saved: TransferFormValue; instances: InstanceResponse[] }) {
  const { t } = useTranslation("transfers")
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(saved)
  const mutation = useMutation({
    mutationFn: transfersApi.saveDefaults,
    onSuccess: async (defaults) => {
      await queryClient.cancelQueries({ queryKey: transferDefaultsQuery.queryKey })
      queryClient.setQueryData(transferDefaultsQuery.queryKey, defaults)
      toast.success(t("settings.saved"))
    },
  })

  const update = (value: TransferFormValue) => {
    setDraft(value)
    if (mutation.isError) mutation.reset()
  }
  const dirty = JSON.stringify(transferDefaultsOf(draft)) !== JSON.stringify(transferDefaultsOf(saved))

  return (
    <Section
      title={t("settings.title")}
      description={t("settings.description")}
      submit={{ label: t("settings.save"), pending: mutation.isPending, dirty, onSubmit: () => mutation.mutate(transferDefaultsOf(draft)) }}
    >
      <TransferForm value={draft} onChange={update} targets={instances} defaults={emptyTransferForm} asDefaults />
      {mutation.isError && (
        <Alert variant="destructive">
          <AlertDescription>{mutation.error.message}</AlertDescription>
        </Alert>
      )}
    </Section>
  )
}
