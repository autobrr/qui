/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { memo, useId, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import type { useInstanceMatches } from "./useInstanceMatches"

interface Props {
  mapping: ReturnType<typeof useInstanceMatches>
  disabled: boolean
  editing?: boolean
}

interface RowProps {
  id: string
  name: string
  value: string
  options: ReadonlyMap<string, string>
  pick: Props["mapping"]["pick"]
  disabled: boolean
}

const MatchRow = memo(function MatchRow({ id, name, value, options, pick, disabled }: RowProps) {
  const { t } = useTranslation("instances")
  const [active, setActive] = useState(false)
  return (
    <li className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 px-3 py-2 text-sm sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      <span className="wrap-anywhere">{name}</span>
      <Select value={value} onValueChange={key => pick(id, key)} onOpenChange={open => open && setActive(true)} disabled={disabled}>
        <SelectTrigger onFocus={() => setActive(true)} className="h-auto min-h-9 w-full whitespace-normal text-left wrap-anywhere *:data-[slot=select-value]:line-clamp-none" aria-label={t("preferences.workflowsOverview.instanceImport.map", { name })}>
          <SelectValue placeholder={t("preferences.workflowsOverview.instanceImport.choose")}>{options.get(value)}</SelectValue>
        </SelectTrigger>
        {active && (
          <SelectContent>
            {Array.from(options, ([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
          </SelectContent>
        )}
      </Select>
    </li>
  )
})

export function WorkflowInstanceMatches({ mapping, disabled, editing }: Props) {
  const { t } = useTranslation("instances")
  const { rows, destinations } = mapping
  const options = useMemo(() => {
    const labels = new Map<string, string>()
    for (const choice of destinations) {
      const inactive = choice.isActive ? "" : ` ${t("preferences.workflowPreview.inactive")}`
      labels.set(choice.key, `${choice.name} (#${choice.instanceId})${inactive}`)
    }
    if (!editing) labels.set("skip", t("preferences.workflowsOverview.instanceImport.skip"))
    return labels
  }, [destinations, editing, t])
  if (!mapping.required) return null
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
          <MatchRow
            key={id}
            id={id}
            name={name}
            value={value}
            options={options}
            pick={mapping.pick}
            disabled={disabled || mapping.loading}
          />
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
