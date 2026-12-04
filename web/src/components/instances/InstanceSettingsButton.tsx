/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Instance } from "@/types"
import { useQueryClient } from "@tanstack/react-query"
import { Cog } from "lucide-react"
import { useState, type SyntheticEvent } from "react"
import { useTranslation } from "react-i18next"
import { InstancePreferencesDialog } from "./preferences/InstancePreferencesDialog"
import { warmInstancePreferences } from "./warmInstancePreferences"

interface InstanceSettingsButtonProps {
  instanceId: number
  instanceName: string
  instance?: Instance
  onClick?: (e: SyntheticEvent) => void
  showButton?: boolean
  defaultTab?: string
  asButton?: boolean
}

export function InstanceSettingsButton({
  instanceId,
  instanceName,
  instance,
  onClick,
  showButton = true,
  defaultTab,
  asButton = false,
}: InstanceSettingsButtonProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const [preferencesOpen, setPreferencesOpen] = useState(false)
  const warm = () => warmInstancePreferences(queryClient, instanceId)

  const handleClick = (e: SyntheticEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onClick?.(e)
    setPreferencesOpen(true)
  }

  return (
    <>
      {showButton && (
        <Tooltip>
          <TooltipTrigger asChild>
            {asButton ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={handleClick}
                onPointerEnter={warm}
                onFocus={warm}
                onTouchStart={warm}
                aria-label={t("header.instanceSettings", { ns: "common" })}
              >
                <Cog className="h-4 w-4" />
              </Button>
            ) : (
              <span
                aria-label={t("header.instanceSettings", { ns: "common" })}
                role="button"
                tabIndex={0}
                className="inline-flex size-11 cursor-pointer items-center justify-center sm:size-auto"
                onClick={handleClick}
                onPointerEnter={warm}
                onFocus={warm}
                onTouchStart={warm}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    handleClick(e)
                  }
                }}
              >
                <Cog className="h-4 w-4" />
              </span>
            )}
          </TooltipTrigger>
          <TooltipContent>
            {t("settingsButton.tooltip")}
          </TooltipContent>
        </Tooltip>
      )}

      <InstancePreferencesDialog
        open={preferencesOpen}
        onOpenChange={setPreferencesOpen}
        instanceId={instanceId}
        instanceName={instanceName}
        instance={instance}
        defaultTab={defaultTab}
      />
    </>
  )
}
