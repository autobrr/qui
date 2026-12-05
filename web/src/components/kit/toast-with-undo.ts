/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ReactNode } from "react"
import { toast } from "sonner"

import i18n from "@/i18n"

export function toastWithUndo(message: string, onUndo: () => void, description?: ReactNode): void {
  toast.success(message, {
    description,
    action: { label: i18n.t("kit.undo", { ns: "common" }), onClick: onUndo },
  })
}
