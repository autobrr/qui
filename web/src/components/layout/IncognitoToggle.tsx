/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { useIncognitoMode } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import { Eye, EyeOff } from "lucide-react"
import { useTranslation } from "react-i18next"

export function IncognitoToggle({ keepOnPhone = false, variant = "outline" }: { keepOnPhone?: boolean; variant?: "outline" | "ghost" }) {
  const { t } = useTranslation()
  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const settled = useClientSettingsSettled()
  const phone = useIsPhone()
  if (phone && !keepOnPhone) return null
  const label = incognitoMode ? t("incognito.turnOff") : t("incognito.turnOn")

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={incognitoMode ? "secondary" : variant}
          size="icon"
          className="shrink-0"
          aria-label={label}
          aria-pressed={incognitoMode}
          aria-disabled={!settled || undefined}
          onClick={() => {
            if (settled) setIncognitoMode(!incognitoMode)
          }}
        >
          {incognitoMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function IncognitoModePicker() {
  const { t } = useTranslation(["common", "torrents"])
  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const settled = useClientSettingsSettled()
  const label = t("torrents:mobileCards.incognito")

  return (
    <div>
      <div className="mb-2 text-sm font-medium">{label}</div>
      <div role="group" aria-label={label} className="grid grid-cols-2 gap-1">
        {([
          { value: false, icon: Eye, text: t("common:incognito.off") },
          { value: true, icon: EyeOff, text: t("common:incognito.on") },
        ] as const).map(({ value, icon: Icon, text }) => {
          const active = incognitoMode === value
          return (
            <button
              key={String(value)}
              type="button"
              aria-pressed={active}
              disabled={!settled}
              onClick={() => {
                if (!active) setIncognitoMode(value)
              }}
              className={cn(
                "flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                active ? "border-primary/50 bg-primary/10 font-medium" : "border-transparent text-muted-foreground hover:bg-accent/50"
              )}
            >
              <Icon aria-hidden="true" className="h-4 w-4" />
              {text}
            </button>
          )
        })}
      </div>
    </div>
  )
}
