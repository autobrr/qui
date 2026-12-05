/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

export interface FeedEdit {
  kind: "rename" | "url"
  path: string
  initial: string
  value: string
  open: boolean
}

interface FeedEditDialogProps {
  edit: FeedEdit | null
  onChange: (edit: FeedEdit) => void
  onSubmit: (edit: FeedEdit) => void
}

export function FeedEditDialog({ edit, onChange, onSubmit }: FeedEditDialogProps) {
  const { t } = useTranslation("rss")
  const keys = edit?.kind === "url"
    ? { title: t("editUrlDialog.title"), description: t("editUrlDialog.description"), placeholder: t("editUrlDialog.placeholder"), cancel: t("editUrlDialog.cancel"), submit: t("editUrlDialog.save") }
    : { title: t("renameDialog.title"), description: t("renameDialog.description"), placeholder: t("renameDialog.placeholder"), cancel: t("renameDialog.cancel"), submit: t("renameDialog.rename") }
  const unchanged = !edit || !edit.value.trim() || edit.value === edit.initial
  const close = () => edit && onChange({ ...edit, open: false })
  const submit = () => {
    if (!edit || unchanged) return
    onSubmit(edit)
  }

  return (
    <Dialog open={edit?.open ?? false} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{keys.title}</DialogTitle>
          <DialogDescription>{keys.description}</DialogDescription>
        </DialogHeader>
        <div className="py-4">
          <Input
            value={edit?.value ?? ""}
            onChange={(e) => edit && onChange({ ...edit, value: e.target.value })}
            placeholder={keys.placeholder}
            aria-label={keys.title}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{keys.cancel}</Button>
          <Button onClick={submit} disabled={unchanged}>{keys.submit}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
