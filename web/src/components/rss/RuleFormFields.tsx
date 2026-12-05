/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronDown } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MultiSelect } from "@/components/ui/multi-select"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { buildCategorySelectOptions, buildTagSelectOptions } from "@/lib/category-utils"
import type { FeedInfo } from "@/lib/rss-tree"
import type { Category } from "@/types"
import { hasAdvancedValue, type RuleFormState } from "./rule-form"

const NO_CATEGORY = "__none__"
const GLOBAL = "__global__"

interface RuleFormFieldsProps {
  state: RuleFormState
  onChange: <K extends keyof RuleFormState>(field: K, value: RuleFormState[K]) => void
  feeds: FeedInfo[]
  categories: Record<string, Category>
  availableTags: string[]
  idPrefix: string
}

export function RuleFormFields({ state, onChange, feeds, categories, availableTags, idPrefix }: RuleFormFieldsProps) {
  const { t } = useTranslation("rss")
  const [advancedOpen, setAdvancedOpen] = useState(() => hasAdvancedValue(state))

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-must-contain`}>{t("ruleForm.mustContain")}</Label>
          <Input
            id={`${idPrefix}-must-contain`}
            placeholder={t("ruleForm.mustContainPlaceholder")}
            value={state.mustContain}
            onChange={(e) => onChange("mustContain", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-must-not-contain`}>{t("ruleForm.mustNotContain")}</Label>
          <Input
            id={`${idPrefix}-must-not-contain`}
            placeholder={t("ruleForm.mustNotContainPlaceholder")}
            value={state.mustNotContain}
            onChange={(e) => onChange("mustNotContain", e.target.value)}
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Switch
          checked={state.useRegex}
          onCheckedChange={(v) => onChange("useRegex", v)}
          id={`${idPrefix}-use-regex`}
        />
        <Label htmlFor={`${idPrefix}-use-regex`}>
          {t("ruleForm.useRegex")}
          <FieldHelp>{t("ruleForm.useRegexHelp")}</FieldHelp>
        </Label>
      </div>

      <Separator />

      <div className="space-y-2">
        <Label>{t("ruleForm.affectedFeeds")}</Label>
        <div className="grid max-h-32 grid-cols-1 gap-2 overflow-y-auto">
          {feeds.map((feed) => (
            <label key={feed.url} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={state.affectedFeeds.includes(feed.url)}
                onChange={(e) => onChange(
                  "affectedFeeds",
                  e.target.checked ? [...state.affectedFeeds, feed.url] : state.affectedFeeds.filter((f) => f !== feed.url)
                )}
                className="rounded"
              />
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{feed.title || feed.url}</span>
                <span className="truncate text-xs text-muted-foreground">{feed.url}</span>
              </div>
            </label>
          ))}
          {feeds.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("ruleForm.noFeedsAvailable")}</p>
          )}
        </div>
      </div>

      <Separator />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-save-path`}>{t("ruleForm.savePath")}</Label>
          <Input
            id={`${idPrefix}-save-path`}
            placeholder={t("ruleForm.savePathPlaceholder")}
            value={state.savePath}
            onChange={(e) => onChange("savePath", e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-category`}>{t("ruleForm.category")}</Label>
          <Select
            value={state.category || NO_CATEGORY}
            onValueChange={(v) => onChange("category", v === NO_CATEGORY ? "" : v)}
          >
            <SelectTrigger id={`${idPrefix}-category`}>
              <SelectValue placeholder={t("ruleForm.selectCategory")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CATEGORY}>{t("ruleForm.noneCategory")}</SelectItem>
              {buildCategorySelectOptions(categories).map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label>{t("ruleForm.tagsLabel")}</Label>
        <MultiSelect
          options={buildTagSelectOptions(availableTags, state.tags)}
          selected={state.tags}
          onChange={(v) => onChange("tags", v)}
          placeholder={t("ruleForm.selectTags")}
          creatable
        />
      </div>

      <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="outline" className="group w-full max-sm:h-11">
            {t("ruleForm.advanced")}
            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-4">
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-episode-filter`}>
              {t("ruleForm.episodeFilter")}
              <FieldHelp>{t("ruleForm.episodeFilterHelp")}</FieldHelp>
            </Label>
            <Input
              id={`${idPrefix}-episode-filter`}
              placeholder={t("ruleForm.episodeFilterPlaceholder")}
              value={state.episodeFilter}
              onChange={(e) => onChange("episodeFilter", e.target.value)}
            />
            <div className="flex items-center gap-2 pt-1">
              <Switch
                checked={state.smartFilter}
                onCheckedChange={(v) => onChange("smartFilter", v)}
                id={`${idPrefix}-smart-filter`}
              />
              <Label htmlFor={`${idPrefix}-smart-filter`}>{t("ruleForm.smartFilter")}</Label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`${idPrefix}-ignore-days`}>{t("ruleForm.ignoreDays")}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id={`${idPrefix}-ignore-days`}
                  type="number"
                  className="w-20"
                  min={0}
                  value={state.ignoreDays}
                  onChange={(e) => onChange("ignoreDays", parseInt(e.target.value) || 0)}
                />
                <span className="text-sm text-muted-foreground">{t("ruleForm.days")}</span>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${idPrefix}-content-layout`}>{t("ruleForm.contentLayout")}</Label>
              <Select
                value={state.contentLayout || GLOBAL}
                onValueChange={(v) => onChange("contentLayout", v === GLOBAL ? "" : v)}
              >
                <SelectTrigger id={`${idPrefix}-content-layout`}>
                  <SelectValue placeholder={t("ruleForm.useGlobalSettings")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={GLOBAL}>{t("ruleForm.useGlobalSettings")}</SelectItem>
                  <SelectItem value="Original">{t("ruleForm.original")}</SelectItem>
                  <SelectItem value="Subfolder">{t("ruleForm.createSubfolder")}</SelectItem>
                  <SelectItem value="NoSubfolder">{t("ruleForm.dontCreateSubfolder")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-add-stopped`}>{t("ruleForm.addStopped")}</Label>
            <Select
              value={state.addStopped === null ? GLOBAL : state.addStopped ? "true" : "false"}
              onValueChange={(v) => onChange("addStopped", v === GLOBAL ? null : v === "true")}
            >
              <SelectTrigger id={`${idPrefix}-add-stopped`}>
                <SelectValue placeholder={t("ruleForm.useGlobalSettings")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={GLOBAL}>{t("ruleForm.useGlobalSettings")}</SelectItem>
                <SelectItem value="true">{t("ruleForm.alwaysAddStopped")}</SelectItem>
                <SelectItem value="false">{t("ruleForm.neverAddStopped")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </>
  )
}
