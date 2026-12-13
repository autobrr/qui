/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useId } from "react"
import { useTranslation } from "react-i18next"
import type { useInstanceMatches } from "./useInstanceMatches"

interface Props {
  mapping: ReturnType<typeof useInstanceMatches>
  disabled: boolean
  editing?: boolean
}

export function WorkflowInstanceMatches({ mapping, disabled, editing }: Props) {
  const { t } = useTranslation("instances")
  if (!mapping.required) return null
  const { rows, destinations } = mapping
  return (
    <fieldset className="flex min-w-0 shrink-0 flex-col gap-3" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">{t("preferences.workflowsOverview.instanceImport.title")}</legend>
      {mapping.error && (
        <div className="flex items-center justify-between gap-2 text-sm text-destructive">
          {mapping.error.message}
          <Button type="button" size="sm" variant="outline" onClick={() => void mapping.retry()}>{t("common:kit.retry")}</Button>
        </div>
      )}
      <ul className="divide-y rounded-lg border">
        {rows.map(({ id, name, value }) => (
          <li key={id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 px-3 py-2 text-sm sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
            <span className="wrap-anywhere">{name}</span>
            <Select value={value} onValueChange={key => mapping.pick(id, key)} disabled={disabled || mapping.loading}>
              <SelectTrigger className="h-auto min-h-9 w-full whitespace-normal text-left wrap-anywhere *:data-[slot=select-value]:line-clamp-none" aria-label={t("preferences.workflowsOverview.instanceImport.map", { name })}>
                <SelectValue placeholder={t("preferences.workflowsOverview.instanceImport.choose")} />
              </SelectTrigger>
              <SelectContent>
                {destinations.map(choice => (
                  <SelectItem key={choice.key} value={choice.key}>
                    {choice.name} (#{choice.instanceId}){!choice.isActive && ` ${t("preferences.workflowPreview.inactive")}`}
                  </SelectItem>
                ))}
                {!editing && <SelectItem value="skip">{t("preferences.workflowsOverview.instanceImport.skip")}</SelectItem>}
              </SelectContent>
            </Select>
          </li>
        ))}
      </ul>
    </fieldset>
  )
}

export function ConfirmInstanceMatches({ mapping, disabled }: Props) {
  const { t } = useTranslation("instances")
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} className="border-muted-foreground disabled:opacity-70" checked={mapping.confirmed} disabled={!mapping.ready || disabled} onCheckedChange={checked => mapping.confirm(checked === true)} />
      <Label htmlFor={id} className="cursor-pointer">{t("preferences.workflowsOverview.instanceImport.confirm")}</Label>
    </div>
  )
}
