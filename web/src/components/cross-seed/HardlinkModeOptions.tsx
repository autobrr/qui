/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InstanceHardlinkSettings } from "@/components/cross-seed/routeProtection"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { useTranslation } from "react-i18next"

interface HardlinkModeOptionsProps {
  instanceId: number
  form: InstanceHardlinkSettings
  disabled: boolean
  onChange: <K extends keyof InstanceHardlinkSettings>(field: K, value: InstanceHardlinkSettings[K]) => void
}

export function HardlinkModeOptions({ instanceId, form, disabled, onChange }: HardlinkModeOptionsProps) {
  const { t } = useTranslation("crossseed")

  return (
    <>
      <Separator />

      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Label>{t("rules.baseDirectories")}</Label>
            <FieldHelp>{t("rules.baseDirectoriesDescription")}</FieldHelp>
          </div>
          <Input
            placeholder={t("rules.baseDirectoriesPlaceholder")}
            value={form.hardlinkBaseDir}
            onChange={(e) => onChange("hardlinkBaseDir", e.target.value)}
            disabled={disabled}
          />
        </div>

        <div className="space-y-2">
          <Label>{t("rules.directoryOrganization")}</Label>
          <Select
            value={form.hardlinkDirPreset}
            onValueChange={(value: "flat" | "by-tracker" | "by-instance") => onChange("hardlinkDirPreset", value)}
            disabled={disabled}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="flat">{t("rules.flat")}</SelectItem>
              <SelectItem value="by-tracker">{t("rules.byTracker")}</SelectItem>
              <SelectItem value="by-instance">{t("rules.byInstance")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-3">
          <Checkbox
            id={`fallback-${instanceId}`}
            checked={form.fallbackToRegularMode}
            onCheckedChange={(checked) => onChange("fallbackToRegularMode", checked === true)}
            disabled={disabled}
          />
          <div className="flex items-center gap-1.5">
            <Label htmlFor={`fallback-${instanceId}`} className="cursor-pointer">
              {t("rules.fallbackToRegular")}
            </Label>
            <FieldHelp>
              {t("rules.fallbackDescription", { mode: form.useReflinks ? t("rules.reflink") : t("rules.hardlink") })}
            </FieldHelp>
          </div>
        </div>
      </div>
    </>
  )
}
