/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { type Theme } from "@/config/themes"
import { useThemeTargetHint } from "@/hooks/useThemeTargetHint"
import { themeVariationColors, type ThemeThumbnailPalette } from "@/lib/theme-thumbnail"
import { cn } from "@/lib/utils"
import { ThemeThumbnail } from "@/components/themes/ThemeThumbnail"
import { useId } from "react"
import { useTranslation } from "react-i18next"

interface CurrentThemeProps {
  theme: Theme
  palette: ThemeThumbnailPalette
  dark: boolean
  variation: string | null
  onVariationSelect: (variationId: string) => void
}

export function CurrentTheme({ theme, palette, dark, variation, onVariationSelect }: CurrentThemeProps) {
  const { t } = useTranslation("settings")
  const hint = useThemeTargetHint()
  const variations = themeVariationColors(theme, dark)
  const titleId = useId()

  return (
    <section aria-labelledby={titleId} className="flex items-center gap-4">
      <ThemeThumbnail palette={palette} className="w-48 shrink-0 shadow-sm max-sm:hidden" />
      <div className="min-w-0 space-y-1.5">
        <p className="text-xs text-muted-foreground">{t("themes.current.label")}</p>
        <h3 id={titleId} className="truncate text-lg font-semibold leading-tight">{theme.name}</h3>
        {theme.description && <p className="text-sm text-muted-foreground sm:line-clamp-2">{theme.description}</p>}
        {variations.length > 0 && (
          <div role="group" aria-label={t("themes.current.colors")} className="flex flex-wrap gap-1 pt-1 max-sm:gap-0">
            {variations.map((v) => (
              <Tooltip key={v.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-pressed={variation === v.id}
                    aria-label={v.id}
                    onClick={() => onVariationSelect(v.id)}
                    className="grid size-7 place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:size-11"
                  >
                    <span
                      className={cn(
                        "size-6 rounded-full ring-offset-2 ring-offset-card max-sm:size-8",
                        variation === v.id ? "ring-2 ring-foreground" : "ring-1 ring-border"
                      )}
                      style={{ backgroundColor: v.color }}
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{v.id}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        )}
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </section>
  )
}
