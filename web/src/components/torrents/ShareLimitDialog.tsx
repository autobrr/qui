/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useInstancesSupport } from "@/hooks/useInstanceCapabilities"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { cn, formatCount } from "@/lib/utils"
import { ChevronRight } from "lucide-react"
import type { ReactNode } from "react"
import { memo, useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { LimitSheet } from "./LimitSheet"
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

  const isMobile = useIsMobile()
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
    <div className={cn("space-y-2", isMobile && "py-3")}>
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
        <SelectTrigger className={cn(isMobile && "h-10 w-full", isUnresolvedMixed(form[key]) && "border-warning")}>
          <SelectValue placeholder={t("shareLimits.selectValue")} />
        </SelectTrigger>
        <SelectContent>{items}</SelectContent>
      </Select>
      {!isMobile && <p className="text-xs text-muted-foreground">{t(helpKey)}</p>}
    </div>
  )

  const moreOptions = (supportsShareLimitsAction || supportsShareLimitsMode) && (
    <Collapsible open={showMore} onOpenChange={setMoreOpen} className={cn(isMobile ? "py-3" : "space-y-4")}>
      <CollapsibleTrigger className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground sm:min-h-7">
        <ChevronRight className={cn("h-4 w-4 transition-transform", showMore && "rotate-90")} />
        {t("dialogs.shareLimit.moreOptions")}
      </CollapsibleTrigger>
      <CollapsibleContent className={cn(isMobile ? "divide-y" : "space-y-4")}>
        {supportsShareLimitsAction && choiceRow("action", "shareLimits.whenLimitsReached", actionItems, "shareLimits.actionWhenReached")}
        {supportsShareLimitsMode && choiceRow("matchingMode", "shareLimits.limitsMatchingMode", matchingModeItems, "shareLimits.matchingModeHelp")}
      </CollapsibleContent>
    </Collapsible>
  )

  const confirmLabel = t("dialogs.applyCount", { count: hashCount, total: formatCount(hashCount) })

  if (isMobile) {
    return (
      <LimitSheet
        open={open}
        onOpenChange={onOpenChange}
        title={t("dialogs.shareLimit.title", { count: hashCount, total: formatCount(hashCount) })}
        description={t("dialogs.shareLimit.description", { count: hashCount })}
        headerAction={
          <Button variant="outline" size="sm" className="shrink-0" onClick={setAllGlobal}>
            {t("dialogs.shareLimit.setAllGlobal")}
          </Button>
        }
        unresolvedMessage={hasUnresolvedMixed ? t("dialogs.shareLimit.unresolvedMixed") : undefined}
        cancelLabel={t("dialogs.shareLimit.cancel")}
        confirmLabel={confirmLabel}
        confirmDisabled={hasUnresolvedMixed}
        onConfirm={handleConfirm}
      >
        {SHARE_LIMIT_FIELDS.map(({ key, labelKey, placeholderKey, helpKeys, step }) => {
          const field = form[key]
          const unresolved = isUnresolvedMixed(field)
          return (
            <div key={key} className="space-y-2 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Label>{t(labelKey)}</Label>
                  {field.isMixed && field.touched && (
                    <p className="text-xs text-muted-foreground">{t("dialogs.shareLimit.wasMixed")}</p>
                  )}
                </div>
                <Select
                  value={unresolved ? "" : field.mode}
                  onValueChange={(value: ShareLimitMode) => updateField(key, { mode: value, touched: true })}
                >
                  <SelectTrigger className={cn("h-10 w-[150px] shrink-0", unresolved && "border-warning")}>
                    <SelectValue placeholder={t("dialogs.shareLimit.selectValue")} />
                  </SelectTrigger>
                  <SelectContent>{modeItems}</SelectContent>
                </Select>
              </div>
              {field.mode === "custom" && !unresolved && (
                <>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step={step}
                    className="h-10"
                    value={field.customValue}
                    onChange={(e) => {
                      const val = key === "ratio" ? parseFloat(e.target.value) : parseInt(e.target.value, 10)
                      if (Number.isFinite(val)) updateField(key, { customValue: val })
                    }}
                    placeholder={t(placeholderKey)}
                  />
                  <p className="text-xs text-muted-foreground">{t(helpKeys.custom)}</p>
                </>
              )}
            </div>
          )
        })}
        {moreOptions}
      </LimitSheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("dialogs.shareLimit.title", { count: hashCount, total: formatCount(hashCount) })}</DialogTitle>
          <DialogDescription>
            {t("dialogs.shareLimit.description", { count: hashCount })}
          </DialogDescription>
        </DialogHeader>
        <div className="py-2 space-y-4">
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={setAllGlobal}>
              {t("dialogs.shareLimit.setAllGlobal")}
            </Button>
          </div>

          {SHARE_LIMIT_FIELDS.map(({ key, labelKey, placeholderKey, helpKeys, step }) => {
            const field = form[key]
            return (
              <div key={key} className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>{t(labelKey)}</Label>
                  {field.isMixed && field.touched && (
                    <span className="text-xs text-muted-foreground">{t("dialogs.shareLimit.wasMixed")}</span>
                  )}
                </div>
                <div className="flex gap-2">
                  <Select
                    value={isUnresolvedMixed(field) ? "" : field.mode}
                    onValueChange={(value: ShareLimitMode) => updateField(key, { mode: value, touched: true })}
                  >
                    <SelectTrigger className="w-[140px]">
                      <SelectValue placeholder={t("dialogs.shareLimit.selectValue")} />
                    </SelectTrigger>
                    <SelectContent>{modeItems}</SelectContent>
                  </Select>
                  {field.mode === "custom" && (
                    <Input
                      type="number"
                      min="0"
                      step={key === "ratio" ? step : undefined}
                      className="flex-1"
                      value={field.customValue}
                      onChange={(e) => {
                        const val = key === "ratio" ? parseFloat(e.target.value) : parseInt(e.target.value, 10)
                        if (Number.isFinite(val)) updateField(key, { customValue: val })
                      }}
                      placeholder={t(placeholderKey)}
                    />
                  )}
                </div>
                {!isUnresolvedMixed(field) && (
                  <p className="text-xs text-muted-foreground">{t(helpKeys[field.mode])}</p>
                )}
              </div>
            )
          })}

          {moreOptions}
        </div>
        <DialogFooter className="flex-col sm:flex-row gap-2">
          {hasUnresolvedMixed && (
            <p className="text-xs text-warning text-left sm:flex-1">
              {t("dialogs.shareLimit.unresolvedMixed")}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("dialogs.shareLimit.cancel")}
            </Button>
            <Button onClick={handleConfirm} disabled={hasUnresolvedMixed}>
              {confirmLabel}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})
