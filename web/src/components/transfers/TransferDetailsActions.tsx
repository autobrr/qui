/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Button } from "@/components/ui/button"
import { useIncognito } from "@/lib/incognito"
import { transfersApi, type TransferRow } from "@/lib/transfers-api"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { RotateCcw, X } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { canCancel, canRetry } from "./transfer-display"

export function TransferDetailsActions({ row }: { row: TransferRow }) {
  const { t } = useTranslation("transfers")
  const incognito = useIncognito()
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [cancelSent, setCancelSent] = useState(false)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["transfers"] })
  const onError = (error: Error) => toast.error(t("actions.failed", { message: incognito.reason(error.message) }))
  const retry = useMutation({
    mutationKey: ["transfers", "retry"],
    mutationFn: transfersApi.retry,
    onSuccess: () => { toast.success(t("actions.retried")); void refresh() },
    onError,
  })
  const cancel = useMutation({
    mutationKey: ["transfers", "cancel"],
    mutationFn: transfersApi.cancel,
    onSuccess: () => {
      setCancelSent(true)
      toast.success(t("actions.cancelled"))
      void refresh()
    },
    onError,
  })
  const retryable = canRetry(row)
  const cancellable = canCancel(row)
  if (!retryable && !cancellable) return null
  const busy = retry.isPending || cancel.isPending

  return (
    <div className="flex flex-wrap gap-2">
      {retryable && (
        <Button size="sm" variant="outline" disabled={busy} pending={retry.isPending} onClick={() => retry.mutate(row.id)}>
          <RotateCcw aria-hidden="true" />
          {t("actions.retry")}
        </Button>
      )}
      {cancellable && (
        <Button size="sm" variant="outline" disabled={busy || cancelSent} pending={cancel.isPending || cancelSent} onClick={() => setAsking(true)}>
          <X aria-hidden="true" />
          {cancelSent ? t("states.cancelling") : t("actions.cancel")}
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("cancelDialog.title")}
        description={t("cancelDialog.description", { name: incognito.torrentName(row) })}
        confirmLabel={t("cancelDialog.confirm")}
        cancelLabel={t("cancelDialog.keep")}
        onConfirm={() => cancel.mutateAsync(row.id)}
      />
    </div>
  )
}
