/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Section } from "@/components/kit/Section"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { instancesQuery } from "@/hooks/useInstances"
import { transferDefaultsQuery, transfersApi, type TransferDefaults } from "@/lib/transfers-api"
import type { InstanceResponse } from "@/types"
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { TransferForm } from "./TransferForm"
import { emptyTransferForm, transferDefaultsOf, transferFormOf, type TransferFormValue } from "./transfer-form-value"

export function TransferDefaultsForm() {
  const { t } = useTranslation("transfers")
  const query = useQuery({ ...transferDefaultsQuery, refetchOnMount: "always" })
  const instances = useQuery({ ...instancesQuery, refetchOnMount: "always", staleTime: 0, enabled: freshRead(query) })
  const [opened, setOpened] = useState(false)
  if (!opened && freshRead(query) && freshRead(instances)) setOpened(true)

  if (!opened || !query.data || !instances.data) {
    return <Section title={t("settings.title")} description={t("settings.description")} queries={[readOf(query), readOf(instances)]} loadingShape="form" />
  }
  return <DefaultsSection saved={transferFormOf(query.data, instances.data)} instances={instances.data} />
}

type Read = Pick<UseQueryResult, "isSuccess" | "isFetchedAfterMount" | "isError" | "isFetching" | "error" | "refetch">

const freshRead = (read: Read) => read.isSuccess && read.isFetchedAfterMount

const readOf = (read: Read) => ({
  isLoading: !freshRead(read) && !(read.isError && !read.isFetching),
  isLoadingError: read.isError && !read.isFetching,
  error: read.error,
  refetch: read.refetch,
})

const sameDefaults = (a: TransferDefaults, b: TransferDefaults) => JSON.stringify(a) === JSON.stringify(b)

function DefaultsSection({ saved, instances }: { saved: TransferFormValue; instances: InstanceResponse[] }) {
  const { t } = useTranslation("transfers")
  const queryClient = useQueryClient()
  const [edited, setEdited] = useState<TransferFormValue | null>(null)
  const draft = edited ?? saved
  const mutation = useMutation({
    mutationFn: transfersApi.saveDefaults,
    onSuccess: async (defaults, submitted) => {
      await queryClient.cancelQueries({ queryKey: transferDefaultsQuery.queryKey })
      queryClient.setQueryData(transferDefaultsQuery.queryKey, defaults)
      setEdited(current => current && sameDefaults(transferDefaultsOf(current), submitted) ? null : current)
      toast.success(t("settings.saved"))
    },
  })

  const update = (value: TransferFormValue) => {
    setEdited(value)
    if (mutation.isError) mutation.reset()
  }
  const dirty = !sameDefaults(transferDefaultsOf(draft), transferDefaultsOf(saved))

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
