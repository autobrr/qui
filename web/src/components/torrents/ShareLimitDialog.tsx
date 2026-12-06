/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useInstancesSupport } from "@/hooks/useInstanceCapabilities"
import { cn } from "@/lib/utils"
import { ChevronRight } from "lucide-react"
import type { ReactNode } from "react"
import { memo, useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { DialogActions } from "@/components/kit/DialogActions"
import {
  buildShareLimitFormState,
  isUnresolvedMixed,
  shareLimitsUnresolved,
  shareLimitValues,
  showsShareLimitChoices,
  type ShareLimitFormState,
  type ShareLimitMode,
  type TorrentLimitSnapshot
} from "./torrentLimitDialogHelpers"

const SHARE_LIMIT_FIELDS = [
  { key: "ratio", labelKey: "dialogs.shareLimit.ratioLimit", placeholderKey: "dialogs.shareLimit.ratioPlaceholder", helpKeys: { global: "dialogs.shareLimit.ratioGlobalHelp", unlimited: "dialogs.shareLimit.ratioUnlimitedHelp", custom: "dialogs.shareLimit.ratioCustomHelp" }, step: "0.01" },
  { key: "seedTime", labelKey: "dialogs.shareLimit.seedingTimeLimit", placeholderKey: "dialogs.shareLimit.seedTimePlaceholder", helpKeys: { global: "dialogs.shareLimit.seedTimeGlobalHelp", unlimited: "dialogs.shareLimit.seedTimeUnlimitedHelp", custom: "dialogs.shareLimit.seedTimeCustomHelp" }, step: "1" },
  { key: "inactiveTime", labelKey: "dialogs.shareLimit.inactiveSeedingLimit", placeholderKey: "dialogs.shareLimit.inactivePlaceholder", helpKeys: { global: "dialogs.shareLimit.inactiveGlobalHelp", unlimited: "dialogs.shareLimit.inactiveUnlimitedHelp", custom: "dialogs.shareLimit.inactiveCustomHelp" }, step: "1" },
] as const

interface ShareLimitDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hashCount: number
  torrents?: TorrentLimitSnapshot[]
  onConfirm: (ratioLimit: number, seedingTimeLimit: number, inactiveSeedingTimeLimit: number, shareLimitAction?: string, shareLimitsMode?: string) => void
  instanceIds: number[] | undefined
}

export const ShareLimitDialog = memo(function ShareLimitDialog({
  open,
  onOpenChange,
  hashCount,
  torrents,
  onConfirm,
  instanceIds,
}: ShareLimitDialogProps) {
  const { t } = useTranslation("torrents")
  const capabilityInstanceIds = open ? instanceIds : []
  const supportsShareLimitsAction = useInstancesSupport(capabilityInstanceIds, "supportsShareLimitsAction")
  const supportsShareLimitsMode = useInstancesSupport(capabilityInstanceIds, "supportsShareLimitsMode")
  const [openedForm, setOpenedForm] = useState(() => buildShareLimitFormState(torrents))
  const [form, setForm] = useState(openedForm)
  const [moreOpen, setMoreOpen] = useState<boolean | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      const next = buildShareLimitFormState(torrents)
      setOpenedForm(next)
      setForm(next)
      setMoreOpen(null)
    }
  }

  const updateField = useCallback(<K extends keyof ShareLimitFormState>(key: K, patch: Partial<ShareLimitFormState[K]>) => {
    setForm(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }))
  }, [])

  const hasUnresolvedMixed = shareLimitsUnresolved(form, supportsShareLimitsAction, supportsShareLimitsMode)
  const showMore = moreOpen ?? showsShareLimitChoices(openedForm, supportsShareLimitsAction, supportsShareLimitsMode)

  const handleConfirm = useCallback((): void => {
    const values = shareLimitValues(form, supportsShareLimitsAction, supportsShareLimitsMode)
    onConfirm(
      values.ratioLimit,
      values.seedingTimeLimit,
      values.inactiveSeedingTimeLimit,
      values.shareLimitAction,
      values.shareLimitsMode
    )
    onOpenChange(false)
  }, [form, onConfirm, onOpenChange, supportsShareLimitsAction, supportsShareLimitsMode])

  const setAllGlobal = useCallback(() => {
    setForm(prev => ({
      ratio: { ...prev.ratio, mode: "global", touched: true },
      seedTime: { ...prev.seedTime, mode: "global", touched: true },
      inactiveTime: { ...prev.inactiveTime, mode: "global", touched: true },
      action: supportsShareLimitsAction ? { ...prev.action, value: "default", touched: true } : prev.action,
      matchingMode: supportsShareLimitsMode ? { ...prev.matchingMode, value: "default", touched: true } : prev.matchingMode,
    }))
  }, [supportsShareLimitsAction, supportsShareLimitsMode])

  const modeItems = (
    <>
      <SelectItem value="global">{t("dialogs.shareLimit.useGlobal")}</SelectItem>
      <SelectItem value="unlimited">{t("dialogs.shareLimit.unlimited")}</SelectItem>
      <SelectItem value="custom">{t("dialogs.shareLimit.custom")}</SelectItem>
    </>
  )
  const actionItems = (
    <>
      <SelectItem value="default">{t("shareLimits.defaultUseGlobal")}</SelectItem>
      <SelectItem value="Stop">{t("shareLimits.stopTorrent")}</SelectItem>
      <SelectItem value="Remove">{t("shareLimits.removeTorrent")}</SelectItem>
      <SelectItem value="RemoveWithContent">{t("shareLimits.removeWithContent")}</SelectItem>
      <SelectItem value="EnableSuperSeeding">{t("shareLimits.enableSuperSeeding")}</SelectItem>
    </>
  )
  const matchingModeItems = (
    <>
      <SelectItem value="default">{t("shareLimits.defaultUseGlobal")}</SelectItem>
      <SelectItem value="MatchAny">{t("shareLimits.matchAnyLimit")}</SelectItem>
      <SelectItem value="MatchAll">{t("shareLimits.matchAllLimits")}</SelectItem>
    </>
  )

  const choiceRow = (key: "action" | "matchingMode", labelKey: string, items: ReactNode, helpKey: string) => (
    <div className="space-y-2 py-3">
      <div className="flex items-center justify-between gap-3">
        <Label>{t(labelKey)}</Label>
        {form[key].isMixed && form[key].touched && (
          <span className="text-xs text-muted-foreground">{t("shareLimits.wasMixed")}</span>
        )}
      </div>
      <Select
        value={isUnresolvedMixed(form[key]) ? "" : form[key].value}
        onValueChange={(value: string) => updateField(key, { value, touched: true })}
      >
        <SelectTrigger className={cn("w-full max-sm:h-10", isUnresolvedMixed(form[key]) && "border-warning")}>
          <SelectValue placeholder={t("shareLimits.selectValue")} />
        </SelectTrigger>
        <SelectContent>{items}</SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{t(helpKey)}</p>
    </div>
  )

  const moreOptions = (supportsShareLimitsAction || supportsShareLimitsMode) && (
    <Collapsible open={showMore} onOpenChange={setMoreOpen} className="py-3">
      <CollapsibleTrigger className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground sm:min-h-7">
        <ChevronRight className={cn("h-4 w-4 transition-transform", showMore && "rotate-90")} />
        {t("dialogs.shareLimit.moreOptions")}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {supportsShareLimitsAction && choiceRow("action", "shareLimits.whenLimitsReached", actionItems, "shareLimits.actionWhenReached")}
        {supportsShareLimitsMode && choiceRow("matchingMode", "shareLimits.limitsMatchingMode", matchingModeItems, "shareLimits.matchingModeHelp")}
      </CollapsibleContent>
    </Collapsible>
  )

  const confirmLabel = t("dialogs.applyCount", { count: hashCount })

  return (
    <ResponsiveDialog
      kind="quick"
      open={open}
      onOpenChange={onOpenChange}
      title={t("dialogs.shareLimit.title", { count: hashCount })}
      description={t("dialogs.shareLimit.description")}
      footer={
        <DialogActions
          note={hasUnresolvedMixed && <p className="text-xs text-warning">{t("dialogs.shareLimit.unresolvedMixed")}</p>}
          secondary={
            <Button variant="outline" onClick={setAllGlobal}>
              {t("dialogs.shareLimit.setAllGlobal")}
            </Button>
          }
        >
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("dialogs.shareLimit.cancel")}
          </Button>
          <Button onClick={handleConfirm} disabled={hasUnresolvedMixed}>
            {confirmLabel}
          </Button>
        </DialogActions>
      }
    >
      <div>
        {SHARE_LIMIT_FIELDS.map(({ key, labelKey, placeholderKey, helpKeys, step }) => {
          const field = form[key]
          const unresolved = isUnresolvedMixed(field)
          return (
            <div key={key} className="space-y-2 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 sm:w-44 sm:shrink-0">
                  <Label>{t(labelKey)}</Label>
                  {field.isMixed && field.touched && (
                    <p className="text-xs text-muted-foreground">{t("dialogs.shareLimit.wasMixed")}</p>
                  )}
                </div>
                <Select
                  value={unresolved ? "" : field.mode}
                  onValueChange={(value: ShareLimitMode) => updateField(key, { mode: value, touched: true })}
                >
                  <SelectTrigger className={cn("w-full max-sm:h-10 sm:w-44", unresolved && "border-warning")}>
                    <SelectValue placeholder={t("dialogs.shareLimit.selectValue")} />
                  </SelectTrigger>
                  <SelectContent>{modeItems}</SelectContent>
                </Select>
              </div>
              {field.mode === "custom" && !unresolved && (
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step={step}
                  className="max-sm:h-10 sm:ml-48 sm:w-44"
                  value={field.customValue}
                  onChange={(e) => {
                    const val = key === "ratio" ? parseFloat(e.target.value) : parseInt(e.target.value, 10)
                    if (Number.isFinite(val)) updateField(key, { customValue: val })
                  }}
                  placeholder={t(placeholderKey)}
                />
              )}
              {!unresolved && <p className="text-xs text-muted-foreground">{t(helpKeys[field.mode])}</p>}
            </div>
          )
        })}
        {moreOptions}
      </div>
    </ResponsiveDialog>
  )
})
