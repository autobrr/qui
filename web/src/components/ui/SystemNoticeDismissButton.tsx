/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { useDismissSystemNotice } from "@/hooks/useSystemNotices"

export function SystemNoticeDismissButton({ kind }: { kind: string }) {
  const { t } = useTranslation("common")
  const dismiss = useDismissSystemNotice()

  return (
    <Button size="xs" variant="ghost" onClick={() => dismiss.mutate(kind)}>
      {t("systemNotice.actions.dismiss")}
    </Button>
  )
}
