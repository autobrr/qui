/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { GlobalInstance, InstanceSelection } from "@/types"
import { useId } from "react"
import { useTranslation } from "react-i18next"

interface SelectionProps {
  choices: GlobalInstance[]
  selection?: InstanceSelection
  onChange: (selection: InstanceSelection) => void
}

export function GlobalInstanceSelection({ choices, selection, onChange }: SelectionProps) {
  const { t } = useTranslation("instances")
  const id = useId()
  const mode = selection?.mode ?? "all"
  const refs = selection?.instances ?? []
  const selected = new Set(refs.map(ref => ref.key))
  const current = new Set(choices.map(choice => choice.key))
  const missing = refs.filter(ref => !current.has(ref.key))
  const remove = (key: string) => onChange({ mode, instances: refs.filter(ref => ref.key !== key) })

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id}>{t("preferences.workflowDialog.global.instances")}</Label>
        <Select value={mode} onValueChange={(next: InstanceSelection["mode"]) => onChange({ mode: next, instances: next === "all" ? [] : refs })}>
          <SelectTrigger id={id} size="sm" className="min-w-40 max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("preferences.workflowDialog.global.all")}</SelectItem>
            <SelectItem value="only">{t("preferences.workflowDialog.global.only")}</SelectItem>
            <SelectItem value="except">{t("preferences.workflowDialog.global.except")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {mode !== "all" && (
        <div className="grid w-full grid-cols-2 gap-x-4 gap-y-3 sm:flex sm:w-auto sm:flex-wrap">
          {choices.map(({ key, name, isActive }) => (
            <Label key={key} className="min-w-0 cursor-pointer">
              <Checkbox className="border-muted-foreground" checked={selected.has(key)} onCheckedChange={checked => checked
                ? onChange({ mode, instances: [...refs, { key, name }] })
                : remove(key)} />
              <span className="wrap-anywhere">{name}</span>
              {!isActive && <span className="text-muted-foreground">{t("preferences.workflowPreview.inactive")}</span>}
            </Label>
          ))}
          {missing.map(ref => (
            <Label key={ref.key} className="min-w-0 cursor-pointer">
              <Checkbox checked onCheckedChange={() => remove(ref.key)} />
              <span className="text-muted-foreground wrap-anywhere">{t("preferences.workflowDialog.global.missing", { name: ref.name ?? ref.key })}</span>
            </Label>
          ))}
        </div>
      )}
    </div>
  )
}
