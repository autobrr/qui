/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ImagePlus, Loader2 } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"

import { REPORT_IMAGE_TYPES } from "@/components/problem-reports/image"
import type { ReportImageControls } from "@/components/problem-reports/report-image"
import { Button } from "@/components/ui/button"

export function ReportImageField({ controls, anonymous }: { controls: ReportImageControls; anonymous: boolean }) {
  const { t } = useTranslation("common")
  const inputRef = useRef<HTMLInputElement>(null)
  if (!controls.available) {
    return anonymous ? (
      <div aria-disabled="true" className="flex items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground opacity-60">
        <ImagePlus className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{t("problemReports.image.signInFirst")}</span>
      </div>
    ) : null
  }
  const { state, disabled } = controls
  const pick = () => inputRef.current?.click()

  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={REPORT_IMAGE_TYPES.join(",")}
        aria-label={t("problemReports.image.pick")}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) controls.add(file)
          event.target.value = ""
        }}
      />
      {state.phase === "ready" ? (
        <div className="flex items-start gap-2 rounded-md border p-1.5">
          <img src={state.preview} alt={t("problemReports.image.preview")} className="max-h-32 min-w-0 rounded-sm object-contain" />
          <div className="ml-auto flex shrink-0 flex-col gap-1.5">
            <Button variant="outline" size="xs" onClick={pick} disabled={disabled}>{t("problemReports.image.replace")}</Button>
            <Button variant="outline" size="xs" onClick={controls.remove} disabled={disabled}>{t("problemReports.image.remove")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          {state.phase === "reading" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <ImagePlus className="h-4 w-4 shrink-0" />}
          <span className="min-w-0 flex-1">{state.phase === "reading" ? t("problemReports.image.reading") : t("problemReports.image.hint")}</span>
          <Button variant="outline" size="xs" onClick={pick} disabled={disabled || state.phase === "reading"}>{t("problemReports.image.pick")}</Button>
        </div>
      )}
      {state.phase === "refused" && (
        <p role="alert" className="text-xs text-destructive">{t(`problemReports.image.errors.${state.refusal}`)}</p>
      )}
      <p className="text-xs text-muted-foreground">{t("problemReports.image.secrets")}</p>
    </div>
  )
}
