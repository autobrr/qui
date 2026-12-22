/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useId, useRef, useState, type FormEvent, type RefObject } from "react"
import { Trans, useTranslation } from "react-i18next"

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { useReturnFocus } from "@/components/kit/use-return-focus"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { guessDisplayProfileIcon, type DisplayProfileColor } from "@/lib/display-profiles"
import { cn } from "@/lib/utils"

import { findDisplayProfileIcon } from "./display-profile-icons"
import { useDisplayProfileNameCheck, useNamedDisplayProfiles } from "./display-profile-names"
import { DisplayProfileIconPicker } from "./DisplayProfileIconPicker"
import { DisplayProfileTile } from "./DisplayProfileTile"

interface NewDisplayProfileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (profileId: string) => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

export function NewDisplayProfileDialog({ open, onOpenChange, onCreated, returnFocusRef }: NewDisplayProfileDialogProps) {
  const { t } = useTranslation("torrents")
  const { active, settled } = useNamedDisplayProfiles()
  const nameRef = useRef<HTMLInputElement>(null)
  const returnFocus = useReturnFocus(returnFocusRef)
  const formId = useId()

  return (
    <ResponsiveDialog
      kind="form"
      size="sm"
      open={open}
      onOpenChange={onOpenChange}
      title={t("displayProfiles.newDialog.title")}
      description={(
        <Trans
          t={t}
          i18nKey="displayProfiles.newDialog.copies"
          values={{ name: active.name }}
          components={{ profile: <span className="font-medium text-foreground" /> }}
        />
      )}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        returnFocus.remember()
        nameRef.current?.focus()
      }}
      onCloseAutoFocus={returnFocus.restore}
      footer={(
        <DialogActions>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("displayProfiles.newDialog.cancel")}</Button>
          <Button type="submit" form={formId} disabled={!settled}>{t("displayProfiles.newDialog.create")}</Button>
        </DialogActions>
      )}
    >
      <NewDisplayProfileForm
        formId={formId}
        nameRef={nameRef}
        onCreated={(profileId) => {
          onOpenChange(false)
          onCreated?.(profileId)
        }}
      />
    </ResponsiveDialog>
  )
}

interface NewDisplayProfileFormProps {
  formId: string
  nameRef: RefObject<HTMLInputElement | null>
  onCreated: (profileId: string) => void
}

function NewDisplayProfileForm({ formId, nameRef, onCreated }: NewDisplayProfileFormProps) {
  const { t } = useTranslation("torrents")
  const { settled, create } = useNamedDisplayProfiles()
  const [name, setName] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [pickedIcon, setPickedIcon] = useState<string | null>(null)
  const [color, setColor] = useState<DisplayProfileColor | null>(null)
  const nameId = useId()
  const messageId = useId()

  const icon = pickedIcon ?? guessDisplayProfileIcon(name)
  const iconLabelKey = findDisplayProfileIcon(icon)!.labelKey
  const { error, shownError, errorTexts, count } = useDisplayProfileNameCheck(name, submitted)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    if (error || !settled) return
    onCreated(create(name, { icon, color }))
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-1.5">
      <Label htmlFor={nameId}>{t("displayProfiles.newDialog.name")}</Label>
      <div className="flex items-center gap-2">
        <DisplayProfileIconPicker icon={icon} color={color} onIconChange={setPickedIcon} onColorChange={setColor}>
          <button
            type="button"
            aria-label={t("displayProfiles.iconPicker.trigger", { icon: t(iconLabelKey) })}
            className="inline-flex shrink-0 rounded-lg outline-none ring-1 ring-border hover:ring-foreground/40 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <DisplayProfileTile profile={{ icon, color, name }} size="lg" />
          </button>
        </DisplayProfileIconPicker>
        <Input
          ref={nameRef}
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t("displayProfiles.newDialog.namePlaceholder")}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={messageId}
          className="h-10 min-w-0 flex-1"
        />
      </div>
      <div id={messageId} className="flex gap-2 pl-12 text-xs leading-4">
        <span className={cn("min-w-0 flex-1", shownError ? "text-destructive" : "text-muted-foreground")}>
          {shownError && errorTexts[shownError]}
        </span>
        <span className={cn("shrink-0 tabular-nums", error === "tooLong" ? "text-destructive" : "text-muted-foreground")}>
          {count}
        </span>
      </div>
    </form>
  )
}
