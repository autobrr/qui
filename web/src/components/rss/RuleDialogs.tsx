/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Eye } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { usePendingRuleNames, useSetRSSRule, type RuleDraft } from "@/hooks/useRSS"
import { getFeedInfos } from "@/lib/rss-tree"
import type { Category, RSSAutoDownloadRule, RSSItems } from "@/types"
import { DEFAULT_RULE_FORM_STATE, formStateOf, ruleOf, type RuleFormState } from "./rule-form"
import { RuleFormFields } from "./RuleFormFields"
import { RulePreviewSheet } from "./RulePreviewSheet"
import { toastFailure } from "./rss-toast"

interface RuleDialogBaseProps {
  instanceId: number
  open: boolean
  onOpenChange: (open: boolean) => void
  feedsData: RSSItems | undefined
  categories: Record<string, Category>
  tags: string[]
}

const EMPTY_RULE_DRAFT: { name: string; form: RuleFormState } = { name: "", form: DEFAULT_RULE_FORM_STATE }

export function AddRuleDialog({ instanceId, open, onOpenChange, feedsData, categories, tags: availableTags }: RuleDialogBaseProps) {
  const { t } = useTranslation("rss")
  const [draft, setDraft] = useState(EMPTY_RULE_DRAFT)
  const setRule = useSetRSSRule(instanceId)
  const feeds = useMemo(() => getFeedInfos(feedsData), [feedsData])

  const handleFieldChange = <K extends keyof RuleFormState>(field: K, value: RuleFormState[K]) => {
    setDraft((prev) => ({ ...prev, form: { ...prev.form, [field]: value } }))
  }

  const handleSubmit = () => {
    if (!draft.name.trim()) {
      toast.error(t("toast.ruleNameRequired"))
      return
    }
    const submitted = draft
    setDraft(EMPTY_RULE_DRAFT)
    onOpenChange(false)
    setRule.mutateAsync({ name: submitted.name.trim(), rule: ruleOf(submitted.form) }).catch((error) => {
      toastFailure(t("toast.failedToCreateRule"), error)
      setDraft((current) => current === EMPTY_RULE_DRAFT ? submitted : current)
      onOpenChange(true)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("addRuleDialog.title")}</DialogTitle>
          <DialogDescription>{t("addRuleDialog.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="add-rule-name">{t("addRuleDialog.ruleName")}</Label>
            <Input
              id="add-rule-name"
              placeholder={t("addRuleDialog.ruleNamePlaceholder")}
              value={draft.name}
              onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            />
          </div>

          <Separator />

          <RuleFormFields
            state={draft.form}
            onChange={handleFieldChange}
            feeds={feeds}
            categories={categories}
            availableTags={availableTags}
            idPrefix="add"
          />
        </div>
        <DialogFooter className="sm:flex-wrap">
          <DraftPreviewButton instanceId={instanceId} feedsData={feedsData} draftOf={() => ruleOf(draft.form)} />
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("addRuleDialog.cancel")}
          </Button>
          <Button onClick={handleSubmit}>
            {t("addRuleDialog.createRule")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface EditRuleDialogProps extends RuleDialogBaseProps {
  ruleName: string
  rule: RSSAutoDownloadRule
}

export function EditRuleDialog({ instanceId, open, onOpenChange, ruleName, rule, feedsData, categories, tags: availableTags }: EditRuleDialogProps) {
  const { t } = useTranslation("rss")
  const [formState, setFormState] = useState<RuleFormState>(() => formStateOf(rule))
  const { formatDate } = useDateTimeFormatters()
  const setRule = useSetRSSRule(instanceId)
  const saving = usePendingRuleNames(instanceId).has(ruleName)
  const feeds = useMemo(() => getFeedInfos(feedsData), [feedsData])
  const lastMatchDate = useMemo(() => {
    if (!rule.lastMatch) return null
    const parsed = new Date(rule.lastMatch)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }, [rule.lastMatch])

  const handleFieldChange = <K extends keyof RuleFormState>(field: K, value: RuleFormState[K]) => {
    setFormState((prev) => ({ ...prev, [field]: value }))
  }

  const handleSubmit = () => {
    onOpenChange(false)
    setRule.mutateAsync({ name: ruleName, rule: ruleOf(formState, rule) }).catch((error) => {
      toastFailure(t("toast.failedToUpdateRuleEdit"), error)
      onOpenChange(true)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("editRuleDialog.title", { name: ruleName })}</DialogTitle>
          <DialogDescription>{t("editRuleDialog.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <RuleFormFields
            state={formState}
            onChange={handleFieldChange}
            feeds={feeds}
            categories={categories}
            availableTags={availableTags}
            idPrefix="edit"
          />

          {lastMatchDate && (
            <div className="space-y-2">
              <Label>{t("ruleForm.lastMatch")}</Label>
              <p className="text-sm text-muted-foreground">{formatDate(lastMatchDate)}</p>
            </div>
          )}
        </div>
        <DialogFooter className="sm:flex-wrap">
          <DraftPreviewButton instanceId={instanceId} feedsData={feedsData} draftOf={() => ruleOf(formState, rule)} />
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("editRuleDialog.cancel")}
          </Button>
          <Button onClick={handleSubmit} pending={saving}>
            {t("editRuleDialog.saveChanges")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface DraftPreviewButtonProps {
  instanceId: number
  feedsData: RSSItems | undefined
  draftOf: () => RSSAutoDownloadRule
}

let previewRuns = 0

function DraftPreviewButton({ instanceId, feedsData, draftOf }: DraftPreviewButtonProps) {
  const { t } = useTranslation("rss")
  const [preview, setPreview] = useState<{ draft: RuleDraft; open: boolean }>()

  return (
    <>
      <p className="text-xs text-muted-foreground sm:basis-full">{t("rules.previewNote")}</p>
      <Button variant="outline" className="sm:mr-auto" onClick={() => {
        previewRuns += 1
        setPreview({ draft: { rule: draftOf(), run: previewRuns }, open: true })
      }}>
        <Eye className="size-4" />
        {t("rules.previewMatches")}
      </Button>
      <RulePreviewSheet
        instanceId={instanceId}
        draft={preview?.draft}
        feedsData={feedsData}
        open={preview?.open ?? false}
        onOpenChange={(open) => setPreview((prev) => prev && { ...prev, open })}
      />
    </>
  )
}
