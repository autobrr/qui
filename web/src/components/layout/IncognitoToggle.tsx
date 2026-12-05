/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { useIncognitoMode } from "@/lib/incognito"
import { Eye, EyeOff } from "lucide-react"
import { useTranslation } from "react-i18next"

export function IncognitoToggle({ keepOnPhone = false }: { keepOnPhone?: boolean }) {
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
          variant={incognitoMode ? "secondary" : "outline"}
          size="icon"
          className="shrink-0"
          aria-label={label}
          aria-pressed={incognitoMode}
          disabled={!settled}
          onClick={() => setIncognitoMode(!incognitoMode)}
        >
          {incognitoMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function IncognitoMenuItem() {
  const { t } = useTranslation()
  const [incognitoMode, setIncognitoMode] = useIncognitoMode()
  const settled = useClientSettingsSettled()

  return (
    <DropdownMenuItem
      role="menuitemcheckbox"
      aria-checked={incognitoMode}
      disabled={!settled}
      onSelect={(event) => {
        event.preventDefault()
        setIncognitoMode(!incognitoMode)
      }}
    >
      {incognitoMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      <span className="min-w-0 flex-1">{t("torrents:mobileCards.incognito")}</span>
      <Switch checked={incognitoMode} tabIndex={-1} aria-hidden="true" className="pointer-events-none" />
    </DropdownMenuItem>
  )
}
