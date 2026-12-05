/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { CardFooter } from "@/components/ui/card"

export function UnsavedMark() {
  const { t } = useTranslation("crossseed")
  return (
    <span role="status" className="flex items-center gap-1.5 text-xs text-warning">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
      {t("form.unsaved")}
    </span>
  )
}

interface TabSaveFooterProps {
  dirty: boolean
  pending?: boolean
  label: string
  onSave: () => void
}

export function TabSaveFooter({ dirty, pending = false, label, onSave }: TabSaveFooterProps) {
  return (
    <CardFooter className="flex flex-wrap items-center justify-end gap-3">
      {dirty && <UnsavedMark />}
      <Button className="min-h-11 md:min-h-9" onClick={onSave} pending={pending}>
        {label}
      </Button>
    </CardFooter>
  )
}
