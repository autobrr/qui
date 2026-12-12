/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SwitchRow } from "@/components/kit/SwitchRow"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import { useIncognito } from "@/lib/incognito"
import { useIncognitoInput } from "@/lib/incognito/useIncognitoInput"
import { TRANSFER_AFTER_VALUES, type InstanceResponse, type TransferAfter, type TransferWayChoice } from "@/types"
import { ChevronDown, SlidersHorizontal } from "lucide-react"
import { useId, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { countChangedOptions, type TransferFormValue } from "./transfer-form-value"

const wayOptions: readonly TransferWayChoice[] = ["auto", "copy", "bittorrent"]
const noCategory = "none"
const sourceCategory = "source"
const categoryPrefix = "category:"
const noTarget = "none"
const optionsGrid = "grid grid-cols-[minmax(0,1fr)] gap-4 @lg:grid-cols-2"

interface TransferFormProps {
  value: TransferFormValue
  onChange: (value: TransferFormValue) => void
  targets: InstanceResponse[] | undefined
  defaults: TransferFormValue
  asDefaults?: boolean
}

export function TransferForm({ value, onChange, targets, defaults, asDefaults = false }: TransferFormProps) {
  const { t } = useTranslation("transfers")
  const incognito = useIncognito()
  const id = useId()
  const target = value.targetInstanceId !== null && targets?.some(instance => instance.id === value.targetInstanceId) ? value.targetInstanceId : null
  const unlisted = value.targetInstanceId !== null && targets !== undefined && target === null ? value.targetInstanceId : null
  const { data: metadata } = useInstanceMetadata(target ?? 0)
  const categories = useMemo(() => {
    const names = Object.keys(metadata?.categories ?? {})
    if (value.category && !names.includes(value.category)) names.push(value.category)
    return names
      .map(name => ({ name, label: incognito.category(name) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [incognito, metadata, value.category])
  const set = (patch: Partial<TransferFormValue>) => onChange({ ...value, ...patch })
  const draft = value !== defaults
  const path = useIncognitoInput(incognito, "savePath", value.savePath, draft, savePath => set({ savePath }))
  const tags = useIncognitoInput(incognito, "tags", value.tags, draft, tags => set({ tags }))
  const changed = countChangedOptions(value, defaults)
  const [moreOpen, setMoreOpen] = useState(() => changed > 0)

  const options = (
    <>
      <div className="space-y-3 @lg:col-span-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-save-path`}>
            {t("form.savePath")}
            <FieldHelp>{t("form.savePathHelp")}</FieldHelp>
          </Label>
          <Input
            id={`${id}-save-path`}
            ref={path.clearOnDelete}
            value={path.value}
            disabled={value.savePathFromSource}
            onChange={event => path.edit(event.target.value)}
            placeholder={path.placeholder ?? (value.savePathFromSource
              ? t("form.sameAsSource")
              : value.category || value.categoryFromSource ? t("form.savePathPlaceholderCategory") : t("form.savePathPlaceholder"))}
          />
        </div>
        <SwitchRow
          label={t("form.savePathFromSource")}
          description={t("form.savePathFromSourceHelp")}
          checked={value.savePathFromSource}
          onCheckedChange={savePathFromSource => set({ savePathFromSource, savePath: "" })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-category`}>{t("form.category")}</Label>
        <Select
          value={value.categoryFromSource ? sourceCategory : value.category ? categoryPrefix + value.category : noCategory}
          onValueChange={option => set(option === sourceCategory ? { categoryFromSource: true, category: "" } : {
            categoryFromSource: false,
            category: option === noCategory ? "" : option.slice(categoryPrefix.length),
          })}
        >
          <SelectTrigger id={`${id}-category`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={sourceCategory}>{t("form.sameAsSource")}</SelectItem>
            <SelectItem value={noCategory}>{t("form.noCategory")}</SelectItem>
            {categories.map(({ name, label }) => (
              <SelectItem key={name} value={categoryPrefix + name}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-way`}>
          {t("form.way")}
          <FieldHelp>{t("form.wayHelp")}</FieldHelp>
        </Label>
        <Select value={value.way} onValueChange={way => set({ way: way as TransferWayChoice })}>
          <SelectTrigger id={`${id}-way`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {wayOptions.map(option => (
              <SelectItem key={option} value={option}>{t(`form.wayOptions.${option}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-3 @lg:col-span-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-tags`}>{value.tagsFromSource ? t("form.extraTags") : t("form.tags")}</Label>
          <Input
            id={`${id}-tags`}
            ref={tags.clearOnDelete}
            value={tags.value}
            onChange={event => tags.edit(event.target.value)}
            placeholder={tags.placeholder ?? t("form.tagsPlaceholder")}
          />
        </div>
        <SwitchRow
          label={t("form.tagsFromSource")}
          checked={value.tagsFromSource}
          onCheckedChange={tagsFromSource => set({ tagsFromSource })}
        />
      </div>

      <div className="@lg:col-span-2">
        <SwitchRow
          label={t("form.moveCrossSeeds")}
          help={t("form.moveCrossSeedsHelp")}
          checked={value.moveCrossSeeds}
          onCheckedChange={moveCrossSeeds => set({ moveCrossSeeds })}
        />
      </div>

      <div className="@lg:col-span-2">
        <SwitchRow
          label={t("form.leaveStopped")}
          checked={value.leaveStopped}
          onCheckedChange={leaveStopped => set({ leaveStopped })}
        />
      </div>
    </>
  )

  return (
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-target`}>{t("form.target")}</Label>
          {targets?.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("form.noTargets")}</p>
          ) : (
            <Select
              value={(target ?? unlisted)?.toString() ?? (asDefaults ? noTarget : "")}
              onValueChange={picked => set({ targetInstanceId: picked === noTarget ? null : Number(picked), category: target === null ? value.category : "" })}
            >
              <SelectTrigger id={`${id}-target`} className="w-full">
                <SelectValue placeholder={t("form.targetPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {asDefaults && <SelectItem value={noTarget}>{t("form.noTarget")}</SelectItem>}
                {unlisted !== null && <SelectItem value={unlisted.toString()}>{t("row.unknownInstance", { id: unlisted })}</SelectItem>}
                {targets?.map(instance => (
                  <SelectItem key={instance.id} value={instance.id.toString()}>{instance.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-after`}>
            {t("form.after")}
            <FieldHelp>{t("form.afterHelp")}</FieldHelp>
          </Label>
          <Select value={value.after} onValueChange={after => set({ after: after as TransferAfter })}>
            <SelectTrigger id={`${id}-after`} className="w-full whitespace-normal text-left data-[size=default]:h-auto data-[size=default]:min-h-9 *:data-[slot=select-value]:line-clamp-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRANSFER_AFTER_VALUES.map(option => (
                <SelectItem key={option} value={option}>{t(`form.afterOptions.${option}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {asDefaults ? <div className={optionsGrid}>{options}</div> : (
          <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="outline" className="group h-auto min-h-9 w-full justify-start max-sm:min-h-11">
                <SlidersHorizontal className="text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col text-left">
                  <span>{t("form.moreOptions")}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">{t("form.moreOptionsHint")}</span>
                </span>
                {changed > 0 && <Badge variant="secondary" className="shrink-0">{t("form.changedCount", { count: changed })}</Badge>}
                <ChevronDown className="text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className={cn(optionsGrid, "pt-4")}>{options}</CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </div>
  )
}
