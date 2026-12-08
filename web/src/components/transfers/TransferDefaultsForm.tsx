/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Section } from "@/components/kit/Section"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { instancesQuery } from "@/hooks/useInstances"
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
  const instances = useQuery(instancesQuery)
  const fresh = query.isSuccess && query.isFetchedAfterMount

  if (!fresh || !instances.data) {
    const read = { isLoading: !query.isError || query.isFetching, isLoadingError: query.isError && !query.isFetching, error: query.error, refetch: query.refetch }
    return <Section title={t("settings.title")} description={t("settings.description")} queries={[read, instances]} loadingShape="form" />
  }
  return <DefaultsSection saved={transferFormOf(query.data, instances.data)} instances={instances.data} />
}

const sameDefaults = (a: TransferFormValue, b: TransferFormValue) => JSON.stringify(transferDefaultsOf(a)) === JSON.stringify(transferDefaultsOf(b))

function DefaultsSection({ saved, instances }: { saved: TransferFormValue; instances: InstanceResponse[] }) {
  const { t } = useTranslation("transfers")
  const queryClient = useQueryClient()
  const [seed, setSeed] = useState(saved)
  const [draft, setDraft] = useState(saved)
  if (!sameDefaults(seed, saved)) {
    setSeed(saved)
    if (sameDefaults(draft, seed)) setDraft(saved)
  }
  const mutation = useMutation({
    mutationFn: transfersApi.saveDefaults,
    onSuccess: async (defaults, submitted) => {
      await queryClient.cancelQueries({ queryKey: transferDefaultsQuery.queryKey })
      queryClient.setQueryData(transferDefaultsQuery.queryKey, defaults)
      setDraft(current => JSON.stringify(transferDefaultsOf(current)) === JSON.stringify(submitted) ? transferFormOf(defaults, instances) : current)
      toast.success(t("settings.saved"))
    },
  })

  const update = (value: TransferFormValue) => {
    setDraft(value)
    if (mutation.isError) mutation.reset()
  }
  const dirty = !sameDefaults(draft, saved)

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
