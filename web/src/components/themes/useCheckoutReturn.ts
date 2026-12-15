/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

type CheckoutReturn = {
  checkoutStatus?: "success"
  paymentStatus?: string
  onPaid: () => void
  onConsumed?: () => void
}

export function useCheckoutReturn({ checkoutStatus, paymentStatus, onPaid, onConsumed }: CheckoutReturn): void {
  const { t } = useTranslation("settings")

  useEffect(() => {
    if (checkoutStatus !== "success") return
    const timer = setTimeout(() => {
      const normalizedPaymentStatus = paymentStatus?.toLowerCase()
      if (normalizedPaymentStatus === "succeeded" || normalizedPaymentStatus === "success") {
        onPaid()
        toast.success(t("themes.license.toasts.paymentCompleted"))
      } else if (normalizedPaymentStatus) {
        toast.error(t("themes.license.toasts.paymentNotCompleted"))
      } else {
        toast.success(t("themes.license.toasts.returnedFromCheckout"))
      }
      onConsumed?.()
    })
    return () => {
      clearTimeout(timer)
    }
  }, [checkoutStatus, paymentStatus, onPaid, onConsumed, t])
}
