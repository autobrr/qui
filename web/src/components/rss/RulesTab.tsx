/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertCircle } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { useQueryClient } from "@tanstack/react-query"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { EmptyTile } from "@/components/kit/EmptyTile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { rssMatchingQuery, usePendingRuleNames, useRemoveRSSRule, useSetRSSRule } from "@/hooks/useRSS"
import type { Category, RSSAutoDownloadRule, RSSItems, RSSRules } from "@/types"
import { RuleCard } from "./RuleCard"
import { EditRuleDialog } from "./RuleDialogs"
import { RulePreviewSheet } from "./RulePreviewSheet"
import { RulesPlaceholder } from "./RSSPlaceholder"
import { toastFailure } from "./rss-toast"

interface RulesTabProps {
  instanceId: number
  rulesData: RSSRules | undefined
  rulesLoading: boolean
  rulesIsError: boolean
  rulesError: unknown
  onRetry: () => void
  onAddRule: () => void
  selectedRuleName?: string
  onRuleSelect: (ruleName: string | undefined) => void
  feedsData: RSSItems | undefined
  categories: Record<string, Category>
  tags: string[]
}

interface EditingRule {
  name: string
  rule: RSSAutoDownloadRule
  session: number
  open: boolean
}

export function RulesTab({ instanceId, rulesData, rulesLoading, rulesIsError, rulesError, onRetry, onAddRule, selectedRuleName, onRuleSelect, feedsData, categories, tags }: RulesTabProps) {
  const { t } = useTranslation("rss")
  const queryClient = useQueryClient()
  const setRule = useSetRSSRule(instanceId)
  const removeRule = useRemoveRSSRule(instanceId)
  const pendingNames = usePendingRuleNames(instanceId)
  const [editing, setEditing] = useState<EditingRule | null>(null)
  const [removing, setRemoving] = useState<{ name: string; open: boolean } | null>(null)

  if (rulesLoading) return <RulesPlaceholder />

  if (rulesIsError) {
    const message = rulesError instanceof Error ? rulesError.message : t("rules.failedToLoadRules")
    return (
      <Card>
        <CardContent className="py-6">
          <Alert variant="destructive" className="flex items-center gap-3 [&>svg]:static [&>svg]:shrink-0 [&>svg~*]:pl-0">
            <AlertCircle className="size-4" />
            <div className="min-w-0 flex-1">
              <AlertTitle>{t("rules.failedToLoadRules")}</AlertTitle>
              <AlertDescription className="break-words">{message}</AlertDescription>
            </div>
            <Button size="sm" variant="outline" className="shrink-0" onClick={onRetry}>
              {t("rules.retry")}
            </Button>
          </Alert>
        </CardContent>
      </Card>
    )
  }

  if (!rulesData || Object.keys(rulesData).length === 0) {
    return <EmptyTile title={t("rules.emptyTitle")} description={t("rules.emptyHint")} onAdd={onAddRule} />
  }

  const toggleRule = (name: string, rule: RSSAutoDownloadRule) => {
    if (pendingNames.has(name)) return
    setRule.mutateAsync({ name, rule: { ...rule, enabled: !rule.enabled } }).catch((error) => toastFailure(t("toast.failedToUpdateRule"), error))
  }

  const confirmRemove = (name: string) => {
    if (selectedRuleName === name) onRuleSelect(undefined)
    removeRule.mutateAsync(name).catch((error) => toastFailure(t("toast.failedToRemoveRule"), error))
  }

  const rules = Object.entries(rulesData).sort(([a], [b]) => a.localeCompare(b))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
        {rules.map(([name, rule]) => (
          <RuleCard
            key={name}
            name={name}
            rule={rule}
            isSelected={selectedRuleName === name}
            onSelect={() => onRuleSelect(selectedRuleName === name ? undefined : name)}
            onPreviewIntent={() => void queryClient.prefetchQuery(rssMatchingQuery(instanceId, name))}
            onToggle={() => toggleRule(name, rule)}
            onEdit={() => setEditing((prev) => ({ name, rule, session: (prev?.session ?? 0) + 1, open: true }))}
            onRemove={() => setRemoving({ name, open: true })}
          />
        ))}
      </div>

      <RulePreviewSheet
        instanceId={instanceId}
        ruleName={selectedRuleName}
        feedsData={feedsData}
        open={!!selectedRuleName}
        onOpenChange={(open) => !open && onRuleSelect(undefined)}
      />

      {editing && (
        <EditRuleDialog
          key={editing.session}
          instanceId={instanceId}
          open={editing.open}
          onOpenChange={(open) => setEditing((prev) => prev && (prev.session === editing.session ? { ...prev, open } : prev))}
          ruleName={editing.name}
          rule={editing.rule}
          feedsData={feedsData}
          categories={categories}
          tags={tags}
        />
      )}

      {removing && (
        <ConfirmDialog
          open={removing.open}
          onOpenChange={(open) => setRemoving((prev) => prev && { ...prev, open })}
          title={t("rules.removeDialog.title", { name: removing.name })}
          description={t("rules.removeDialog.description")}
          confirmLabel={t("rules.removeDialog.confirm")}
          onConfirm={() => confirmRemove(removing.name)}
        />
      )}
    </div>
  )
}
