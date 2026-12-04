/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { Link } from "@tanstack/react-router"
import { AlertTriangle } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { InstanceResponse } from "@/types"

interface PasswordIssuesBannerProps {
  instances: readonly InstanceResponse[]
  className?: string
  settingsLink?: boolean
}

export function PasswordIssuesBanner({ instances, className, settingsLink = true }: PasswordIssuesBannerProps) {
  const { t } = useTranslation("instances")
  const hasDecryptionErrors = instances.some(instance => instance.hasDecryptionError)

  if (!hasDecryptionErrors) {
    return null
  }

  return (
    <Alert className={cn("mb-6", className)}>
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{t("passwordBanner.title")}</AlertTitle>
      <AlertDescription>
        <p>{t("passwordBanner.description")}</p>
        {settingsLink && (
          <Button asChild size="sm" variant="outline" className="mt-2">
            <Link to="/settings" search={{ tab: "instances" }}>{t("passwordBanner.openSettings")}</Link>
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}
