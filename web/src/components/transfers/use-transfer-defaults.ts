/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { instancesQuery } from "@/hooks/useInstances"
import { transferDefaultsQuery } from "@/lib/transfers-api"
import type { InstanceResponse } from "@/types"
import { useQuery } from "@tanstack/react-query"
import { useMemo, useState } from "react"
import { emptyTransferForm, transferFormOf, type TransferFormValue } from "./transfer-form-value"

export function useTransferDefaultsForm(targets: InstanceResponse[] | undefined) {
  const defaults = useQuery(transferDefaultsQuery)
  const base = useMemo(() => defaults.data ? transferFormOf(defaults.data, targets) : emptyTransferForm, [defaults.data, targets])
  const [edited, setEdited] = useState<TransferFormValue | null>(null)
  const instances = useQuery(instancesQuery)
  const failed = [...defaults.isError ? [defaults] : [], ...instances.isLoadingError ? [instances] : []]
  return { value: edited ?? base, base, setValue: setEdited, ready: defaults.isSuccess && targets !== undefined, failed }
}
