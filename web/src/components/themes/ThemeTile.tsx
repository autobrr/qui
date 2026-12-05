/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { type Theme } from "@/config/themes"
import { type ThemeThumbnailPalette } from "@/lib/theme-thumbnail"
import { cn } from "@/lib/utils"
import { ThemeThumbnail } from "@/components/themes/ThemeThumbnail"
import { Check, Lock, MoreVertical, Pencil, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

export interface CustomThemeFileRef {
  id: string
  label: string
  css: string
}

interface CustomThemeActionsProps {
  file: CustomThemeFileRef
  onEdit: (file: CustomThemeFileRef) => void
  onRemove: (file: CustomThemeFileRef) => void
  className?: string
}

export function CustomThemeActions({ file, onEdit, onRemove, className }: CustomThemeActionsProps) {
  const { t } = useTranslation("settings")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("size-6 shrink-0", className)}
          aria-label={t("themes.custom.actionsFor", { theme: file.label })}
        >
          <MoreVertical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onEdit(file)}>
          <Pencil />
          {t("themes.custom.edit")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onRemove(file)}>
          <Trash2 />
          {t("themes.custom.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface ThemeTileProps {
  theme: Theme
  palette: ThemeThumbnailPalette
  variations: Array<{ id: string; color: string }>
  isSelected: boolean
  onSelect: () => void
  customFile?: CustomThemeFileRef
  onEdit: (file: CustomThemeFileRef) => void
  onRemove: (file: CustomThemeFileRef) => void
}

export function ThemeTile({ theme, palette, variations, isSelected, onSelect, customFile, onEdit, onRemove }: ThemeTileProps) {
  const { t } = useTranslation("settings")
  return (
    <li className="relative">
      <Tooltip disabled={!theme.description}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-pressed={isSelected}
            onClick={onSelect}
            className={cn(
              "flex w-full flex-col gap-1.5 rounded-lg border bg-card p-1.5 text-left outline-none transition-colors hover:border-muted-foreground/50 focus-visible:ring-3 focus-visible:ring-ring/50",
              isSelected && "border-primary ring-1 ring-primary hover:border-primary"
            )}
          >
            <span className="relative block">
              <ThemeThumbnail palette={palette} className={cn(theme.locked && "opacity-60")} />
              {variations.length > 1 && (
                <span className="pointer-events-none absolute bottom-1.5 left-1.5 flex -space-x-1">
                  {variations.slice(0, 3).map((v) => (
                    <span key={v.id} aria-hidden="true" className="size-2.5 rounded-full ring-2 ring-background/80" style={{ backgroundColor: v.color }} />
                  ))}
                  <span className="sr-only">{t("themes.selector.variationCount", { count: variations.length })}</span>
                </span>
              )}
            </span>
            <span className={cn("flex min-w-0 items-center gap-1 px-0.5 text-xs font-medium", customFile && "pr-6")}>
              <span className="line-clamp-2 break-words">{theme.name}</span>
              {isSelected && <Check aria-hidden="true" className="size-3.5 shrink-0 text-primary" />}
              {theme.locked && (
                <>
                  <Lock aria-hidden="true" className="ml-auto size-3 shrink-0 text-muted-foreground" />
                  <span className="sr-only">{t("themes.selector.needsLicense")}</span>
                </>
              )}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{theme.description}</TooltipContent>
      </Tooltip>
      {customFile && (
        <CustomThemeActions file={customFile} onEdit={onEdit} onRemove={onRemove} className="absolute right-1 bottom-1 max-sm:size-8 max-sm:-right-0.5 max-sm:-bottom-1" />
      )}
    </li>
  )
}
