/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import type { SelfUpdate } from "@/hooks/useSelfUpdate"

export function useUpdateGuidance({ selfUpdateAvailable, selfUpdateUnavailableReason, supportChecking, supportCheckFailed }: SelfUpdate) {
  const guidance = useGuidance(selfUpdateUnavailableReason)
  return { guidance, howTo: !supportChecking && !supportCheckFailed && !selfUpdateAvailable && guidance !== undefined }
}

function useGuidance(reason: SelfUpdate["selfUpdateUnavailableReason"]) {
  const { t } = useTranslation("settings")
  switch (reason) {
    case "container":
      return { reason: t("application.update.unavailable.container.reason"), step: t("application.update.unavailable.container.step"), url: "https://getqui.com/docs/getting-started/docker/" }
    case "disabled":
      return { reason: t("application.update.unavailable.disabled.reason"), step: t("application.update.unavailable.disabled.step"), url: "https://getqui.com/docs/configuration/reference/#settings" }
    case "development":
      return { reason: t("application.update.unavailable.development.reason"), step: t("application.update.unavailable.development.step"), url: "https://getqui.com/docs/getting-started/installation/#manual-download" }
    case "directory":
      return { reason: t("application.update.unavailable.directory.reason"), step: t("application.update.unavailable.directory.step"), url: "https://getqui.com/docs/getting-started/installation/#updating" }
    default:
      return undefined
  }
}
