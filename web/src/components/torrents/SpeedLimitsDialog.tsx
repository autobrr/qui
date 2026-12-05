/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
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
import { Switch } from "@/components/ui/switch"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { formatCount } from "@/lib/utils"
import { memo, useCallback, useState } from "react"
import { useTranslation } from "react-i18next"
import { LimitSheet } from "./LimitSheet"
import {
  buildSpeedLimitFormState,
  isUnresolvedMixed,
  speedLimitsUnresolved,
  speedLimitValues,
  type SpeedLimitField,
  type SpeedLimitFormState,
  type TorrentLimitSnapshot
} from "./torrentLimitDialogHelpers"

const SPEED_LIMIT_FIELDS = [
  { key: "upload", labelKey: "dialogs.speedLimits.uploadLimit" },
  { key: "download", labelKey: "dialogs.speedLimits.downloadLimit" },
] as const

interface SpeedLimitsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hashCount: number
  torrents?: TorrentLimitSnapshot[]
  onConfirm: (uploadLimit: number, downloadLimit: number) => void
}

export const SpeedLimitsDialog = memo(function SpeedLimitsDialog({
  open,
  onOpenChange,
  hashCount,
  torrents,
  onConfirm,
}: SpeedLimitsDialogProps) {
  const { t } = useTranslation("torrents")
  const [form, setForm] = useState(() => buildSpeedLimitFormState(torrents))
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setForm(buildSpeedLimitFormState(torrents))
  }

  const updateField = useCallback((key: keyof SpeedLimitFormState, patch: Partial<SpeedLimitField>) => {
    setForm(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }))
  }, [])

  const hasUnresolvedMixed = speedLimitsUnresolved(form)

  const handleConfirm = useCallback((): void => {
    const values = speedLimitValues(form)
    onConfirm(values.uploadLimit, values.downloadLimit)
  }, [form, onConfirm])

  const isMobile = useIsMobile()
  if (isMobile) {
    return (
      <LimitSheet
        open={open}
        onOpenChange={onOpenChange}
        title={t("dialogs.speedLimits.title", { count: hashCount, total: formatCount(hashCount) })}
        description={t("dialogs.speedLimits.description")}
        unresolvedMessage={hasUnresolvedMixed ? t("dialogs.speedLimits.unresolvedMixed") : undefined}
        cancelLabel={t("dialogs.speedLimits.cancel")}
        confirmLabel={t("dialogs.applyCount", { count: hashCount, total: formatCount(hashCount) })}
        confirmDisabled={hasUnresolvedMixed}
        onConfirm={handleConfirm}
      >
        {SPEED_LIMIT_FIELDS.map(({ key, labelKey }) => {
          const field = form[key]
          return (
            <div key={key} className="space-y-2 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Label htmlFor={`${key}EnabledSheet`}>{t(labelKey)}</Label>
                  {isUnresolvedMixed(field) && (
                    <p className="text-xs text-warning">{t("dialogs.speedLimits.selectValue")}</p>
                  )}
                  {field.isMixed && field.touched && (
                    <p className="text-xs text-muted-foreground">{t("dialogs.speedLimits.wasMixed")}</p>
                  )}
                </div>
                <Switch
                  id={`${key}EnabledSheet`}
                  checked={field.enabled}
                  onCheckedChange={(enabled) => updateField(key, { enabled, touched: true })}
                />
              </div>
              {field.enabled && (
                <Input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  className="h-10"
                  value={field.limit}
                  onChange={(e) => updateField(key, { limit: parseInt(e.target.value) || 0, touched: true })}
                  placeholder="0"
                />
              )}
            </div>
          )
        })}
      </LimitSheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("dialogs.speedLimits.title", { count: hashCount, total: formatCount(hashCount) })}</DialogTitle>
          <DialogDescription>
            {t("dialogs.speedLimits.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="py-2 space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Switch
                  id="uploadEnabled"
                  checked={form.upload.enabled}
                  onCheckedChange={(enabled) => updateField("upload", { enabled, touched: true })}
                />
                <Label htmlFor="uploadEnabled">{t("dialogs.speedLimits.uploadLimit")}</Label>
              </div>
              {isUnresolvedMixed(form.upload) && (
                <span className="text-xs text-warning">{t("dialogs.speedLimits.selectValue")}</span>
              )}
              {form.upload.isMixed && form.upload.touched && (
                <span className="text-xs text-muted-foreground">{t("dialogs.speedLimits.wasMixed")}</span>
              )}
            </div>
            <Input
              type="number"
              min="0"
              value={form.upload.limit}
              disabled={!form.upload.enabled}
              onChange={(e) => updateField("upload", { limit: parseInt(e.target.value) || 0, touched: true })}
              placeholder="0"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Switch
                  id="downloadEnabled"
                  checked={form.download.enabled}
                  onCheckedChange={(enabled) => updateField("download", { enabled, touched: true })}
                />
                <Label htmlFor="downloadEnabled">{t("dialogs.speedLimits.downloadLimit")}</Label>
              </div>
              {isUnresolvedMixed(form.download) && (
                <span className="text-xs text-warning">{t("dialogs.speedLimits.selectValue")}</span>
              )}
              {form.download.isMixed && form.download.touched && (
                <span className="text-xs text-muted-foreground">{t("dialogs.speedLimits.wasMixed")}</span>
              )}
            </div>
            <Input
              type="number"
              min="0"
              value={form.download.limit}
              disabled={!form.download.enabled}
              onChange={(e) => updateField("download", { limit: parseInt(e.target.value) || 0, touched: true })}
              placeholder="0"
            />
          </div>
        </div>
        <DialogFooter className="flex-col sm:flex-row gap-2">
          {hasUnresolvedMixed && (
            <p className="text-xs text-warning text-left sm:flex-1">
              {t("dialogs.speedLimits.unresolvedMixed")}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("dialogs.speedLimits.cancel")}
            </Button>
            <Button onClick={handleConfirm} disabled={hasUnresolvedMixed}>
              {t("dialogs.applyCount", { count: hashCount, total: formatCount(hashCount) })}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})
