/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { IncognitoModePicker } from "@/components/layout/IncognitoToggle"
import { QuickThemeRow, QuickThemeVariations } from "@/components/themes/QuickThemeRow"
import { useThemeState } from "@/components/themes/useThemeState"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { getThemeById } from "@/config/themes"
import { useCustomThemes } from "@/hooks/useCustomThemes"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { useThemeCatalog } from "@/hooks/useThemeCatalog"
import { useThemeVisibility } from "@/hooks/useThemeVisibility"
import { themeThumbnailPalette, themeVariationColors } from "@/lib/theme-thumbnail"
import { cn } from "@/lib/utils"
import {
  getThemeVariation,
  setTheme,
  setThemeMode,
  setThemeVariation,
  type ThemeMode
} from "@/utils/theme"
import { Link } from "@tanstack/react-router"
import { KeyRound, ListChecks, Monitor, Moon, Sun } from "lucide-react"
import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export function MobileAppearanceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("common")
  const { t: tTorrents } = useTranslation("torrents")
  const isMobile = useIsMobile()
  const { viewMode, setViewMode, viewModes } = usePersistedCompactViewState(isMobile ? "mobile" : "desktop")
  const { customThemes } = useCustomThemes()
  const { currentMode, currentTheme, dark } = useThemeState()
  const [themeVisibility] = useThemeVisibility()
  const themeCatalog = useThemeCatalog(customThemes, { visibility: themeVisibility, currentThemeId: currentTheme.id })
  const hasLockedThemes = themeCatalog.some((theme) => theme.locked)

  const handleModeSelect = useCallback(async (mode: ThemeMode) => {
    await setThemeMode(mode)
    const modeNames = { light: t("themeToggle.light"), dark: t("themeToggle.dark"), auto: t("themeToggle.system") }
    toast.success(t("themeToggle.switchedToMode", { mode: modeNames[mode] }))
  }, [t])

  const handleThemeSelect = useCallback(async (themeId: string) => {
    if (getThemeById(themeId)?.locked) {
      toast.error(t("themeToggle.premiumThemeError"))
      return
    }

    await setTheme(themeId)
    const theme = getThemeById(themeId)
    toast.success(t("themeToggle.switchedToTheme", { theme: theme?.name || themeId }))
  }, [t])

  const handleVariationSelect = useCallback(async (themeId: string, variationId: string): Promise<boolean> => {
    if (getThemeById(themeId)?.locked) {
      toast.error(t("themeToggle.premiumThemeError"))
      return false
    }

    await setTheme(themeId)
    await setThemeVariation(variationId)
    const theme = getThemeById(themeId)
    toast.success(t("themeToggle.switchedToThemeVariation", { theme: theme?.name || themeId, variation: variationId }))
    return true
  }, [t])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        className="flex max-h-[85dvh] max-w-md flex-col gap-4 overflow-hidden outline-none [@media(max-height:35rem)]:overflow-y-auto"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("themeToggle.appearance")}</DialogTitle>
        </DialogHeader>

        <div className="shrink-0 space-y-4">
          <div>
            <div className="text-sm font-medium mb-2">{t("themeToggle.mode")}</div>
            <div role="group" aria-label={t("themeToggle.mode")} className="grid grid-cols-3 gap-1">
              {([
                { mode: "light", icon: Sun, label: t("themeToggle.light") },
                { mode: "dark", icon: Moon, label: t("themeToggle.dark") },
                { mode: "auto", icon: Monitor, label: t("themeToggle.system") },
              ] as const).map(({ mode, icon: Icon, label }) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={currentMode === mode}
                  onClick={() => {
                    handleModeSelect(mode)
                    onOpenChange(false)
                  }}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-md border px-2 py-2 text-sm transition-colors",
                    currentMode === mode ? "border-primary/50 bg-primary/10 font-medium" : "border-transparent text-muted-foreground hover:bg-accent/50"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-sm font-medium mb-2">{tTorrents("filterSidebar.viewMode")}</div>
            <div className="grid grid-cols-3 gap-1">
              {viewModes.map((mode) => (
                <button
                  key={mode}
                  aria-pressed={viewMode === mode}
                  onClick={() => setViewMode(mode)}
                  className={cn(
                    "px-3 py-2 rounded-md border text-sm transition-colors",
                    viewMode === mode ? "border-primary/50 bg-primary/10 font-medium" : "border-transparent text-muted-foreground hover:bg-accent/50"
                  )}
                >
                  {isMobile
                    ? mode === "normal" ? tTorrents("filterSidebar.viewModeNormal") : mode === "compact" ? tTorrents("filterSidebar.viewModeCompact") : tTorrents("filterSidebar.viewModeUltra")
                    : mode === "normal" ? tTorrents("statusBar.viewModes.table") : mode === "dense" ? tTorrents("statusBar.viewModes.dense") : tTorrents("statusBar.viewModes.stacked")}
                </button>
              ))}
            </div>
          </div>

          <IncognitoModePicker />

          <div className="text-sm font-medium">{t("themeToggle.theme")}</div>
        </div>

        <div className="-mx-6 -mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 [@media(max-height:35rem)]:flex-none [@media(max-height:35rem)]:overflow-visible">
          <div className="space-y-1">
            {themeCatalog.map((theme) => {
              const isLocked = !!theme.locked
              const isCurrent = currentTheme.id === theme.id
              const variation = getThemeVariation(theme.id)
              const variations = themeVariationColors(theme, dark)

              return (
                <div key={theme.id} className={cn("rounded-md", isCurrent && "bg-accent")}>
                  <button
                    type="button"
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => {
                      handleThemeSelect(theme.id)
                      onOpenChange(false)
                    }}
                    disabled={isLocked}
                    className={cn(
                      "w-full rounded-md px-3 py-2 text-left text-sm transition-colors",
                      !isCurrent && "hover:bg-accent/50",
                      isLocked && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <QuickThemeRow
                      theme={theme}
                      palette={themeThumbnailPalette(theme, dark, variation)}
                      variations={variations}
                      isCurrent={isCurrent}
                    />
                  </button>
                  {isCurrent && variations.length > 0 && (
                    <QuickThemeVariations
                      variations={variations}
                      selected={variation}
                      onSelect={async (variationId) => {
                        if (await handleVariationSelect(theme.id, variationId)) onOpenChange(false)
                      }}
                      className="gap-0 px-3 pb-2 [&_button]:size-11 [&_button>span]:size-7"
                    />
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <div className="-mx-6 -mb-4 shrink-0 border-t px-6 pt-2">
          <Link
            to="/settings"
            search={{ tab: "themes", modal: "theme-menu" }}
            onClick={() => onOpenChange(false)}
            className="flex min-h-11 items-center gap-2 rounded-md px-3 text-sm hover:bg-accent/50"
          >
            <ListChecks className="h-4 w-4" />
            {t("settings:themes.menu.button")}
          </Link>
          {hasLockedThemes && (
            <Link
              to="/settings"
              search={{ tab: "themes" }}
              hash="license-manager"
              onClick={() => onOpenChange(false)}
              className="flex min-h-11 items-center gap-2 rounded-md px-3 text-sm hover:bg-accent/50"
            >
              <KeyRound className="h-4 w-4" />
              {t("themeToggle.unlockThemes")}
            </Link>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
