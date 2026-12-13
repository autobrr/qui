/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MultiSelect } from "@/components/ui/multi-select"
import {
  ResponsiveCommand, ResponsiveCommandEmpty, ResponsiveCommandGroup, ResponsiveCommandInput,
  ResponsiveCommandItem, ResponsiveCommandList, ResponsiveCommandPopover
} from "@/components/ui/responsive-command-popover"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { useIncognitoInput } from "@/lib/incognito/useIncognitoInput"
import type { GlobalInstance, InstanceReference, RuleCondition } from "@/types"
import { useQueries } from "@tanstack/react-query"
import { ChevronsUpDown } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

interface InstanceValuesProps {
  choices?: GlobalInstance[]
  selected: InstanceReference[]
  onChange: (refs: InstanceReference[]) => void
}

export function InstanceValues({ choices, selected, onChange }: InstanceValuesProps) {
  const { t } = useTranslation("instances")
  const options = new Map(choices?.map(({ key, name, isActive }) => [key, {
    value: key, label: isActive ? name : `${name} (${t("preferences.workflowPreview.inactive")})`,
  }]))
  for (const { key, name } of selected) {
    if (!options.has(key)) options.set(key, {
      value: key, label: choices ? t("preferences.workflowDialog.global.missing", { name: name ?? key }) : name ?? key,
    })
  }
  return (
    <MultiSelect
      className="min-h-8 px-2 py-1 text-xs sm:w-60"
      disabled={!choices}
      placeholder={t("preferences.workflowDialog.instanceCondition.required")}
      title={t("preferences.workflowDialog.global.instances")}
      options={[...options.values()]}
      selected={selected.map(ref => ref.key)}
      onChange={keys => onChange(keys.map(key => ({ key, name: choices?.find(choice => choice.key === key)?.name ?? selected.find(ref => ref.key === key)?.name })))}
    />
  )
}

export function suggestionKind(condition: RuleCondition) {
  if (condition.operator === "EXISTS_IN" || condition.operator === "CONTAINS_IN" || condition.field === "CATEGORY") return "category"
  if (condition.field === "TAGS" || condition.field === "CROSS_SEED_TAGS") return "tag"
  if (condition.field === "TRACKER" || condition.field === "TRACKERS") return "tracker"
}

interface SuggestionsProps {
  condition: RuleCondition
  kind: NonNullable<ReturnType<typeof suggestionKind>>
  sources: GlobalInstance[]
  onChange: (value: string) => void
}

export function InstanceSuggestionInput({ condition, sources, kind, onChange, placeholder }: SuggestionsProps & { placeholder: string }) {
  const view = useIncognito()
  const input = useIncognitoInput(view, kind, condition.value ?? "", true, onChange)
  return (
    <>
      <Input
        ref={input.clearOnDelete}
        className="h-8 min-w-0 flex-1"
        value={input.value}
        onChange={event => input.edit(event.target.value)}
        placeholder={input.placeholder ?? placeholder}
      />
      {!condition.regex && condition.operator !== "MATCHES" && (
        <InstanceSuggestions condition={condition} sources={sources} kind={kind} onChange={input.pick} />
      )}
    </>
  )
}

function InstanceSuggestions({ condition, sources, kind, onChange }: SuggestionsProps) {
  const { t } = useTranslation("automations")
  const [open, setOpen] = useState(false)
  const title = t("instances:preferences.workflowDialog.instanceCondition.suggestions")
  function select(value: string) {
    onChange(value)
    setOpen(false)
  }
  return (
    <ResponsiveCommandPopover open={open} onOpenChange={setOpen} title={title} popoverWidth="min(320px, 85vw)" popoverAlign="end" trigger={(
      <Button type="button" variant="outline" size="icon" className="size-8" aria-label={title} aria-expanded={open}>
        <ChevronsUpDown className="size-4" />
      </Button>
    )}>
      <SuggestionList condition={condition} sources={sources} kind={kind} onChange={select} />
    </ResponsiveCommandPopover>
  )
}

function SuggestionList({ condition, sources, kind, onChange }: SuggestionsProps) {
  const { t, i18n } = useTranslation("automations")
  const mask = useIncognito()[kind]
  const results = useQueries({
    queries: sources.map(({ instanceId, key }) => ({
      queryKey: ["workflow-suggestions", key, instanceId, kind],
      queryFn: async () => {
        if (kind === "tag") return await api.getTags(instanceId) ?? []
        if (kind === "tracker") return Object.keys(await api.getActiveTrackers(instanceId) ?? {})
        return Object.keys(await api.getCategories(instanceId) ?? {})
      },
      staleTime: 30000,
      retry: false,
    })),
  })
  const byValue = new Map<string, string[]>()
  for (const [index, result] of results.entries()) {
    for (const value of new Set(result.data)) {
      if (!value) continue
      const names = byValue.get(value) ?? []
      names.push(sources[index].name)
      byValue.set(value, names)
    }
  }
  const uncategorized = condition.field === "CATEGORY" && (condition.operator === "EQUAL" || condition.operator === "NOT_EQUAL")
  const list = new Intl.ListFormat(i18n.language)
  const failed = sources.filter((_, index) => results[index]?.isError)
  return (
    <ResponsiveCommand>
      <ResponsiveCommandInput placeholder={t("common:placeholders.search")} />
      <ResponsiveCommandList>
        {results.some(result => result.isPending) ? (
          <p className="p-2 text-sm text-muted-foreground">{t("common:mobileNav.loading")}</p>
        ) : <ResponsiveCommandEmpty>{t("common:feedback.noResultsFound")}</ResponsiveCommandEmpty>}
        {failed.length > 0 && <p className="p-2 text-sm text-muted-foreground">{t("common:status.unavailable")} · {list.format(failed.map(source => source.name))}</p>}
        <ResponsiveCommandGroup>
          {uncategorized && <ResponsiveCommandItem onSelect={() => onChange("")}>{t("automations:queryBuilder.uncategorized")}</ResponsiveCommandItem>}
          {[...byValue].sort(([a], [b]) => a.localeCompare(b)).map(([value, names]) => {
            const label = mask(value)
            return (
              <ResponsiveCommandItem key={value} value={value} keywords={label === value ? undefined : [label]} onSelect={() => onChange(value)} className="flex flex-wrap justify-between gap-2 wrap-anywhere">
                <span>{label}</span>
                <span className="text-xs text-muted-foreground">{list.format(names)}</span>
              </ResponsiveCommandItem>
            )
          })}
        </ResponsiveCommandGroup>
      </ResponsiveCommandList>
    </ResponsiveCommand>
  )
}
