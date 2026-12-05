/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useDebounce } from "@/hooks/useDebounce"
import { api } from "@/lib/api"
import type { AutomationInput, GlobalRuleSkip } from "@/types"
import { keepPreviousData, useQuery } from "@tanstack/react-query"

export function useGlobalRuleSkips(draft: AutomationInput | null): GlobalRuleSkip[] {
  const checkedDraft = useDebounce(draft ? JSON.stringify(draft) : "", 400)
  const check = useQuery({
    queryKey: ["automations", "global", "check", checkedDraft],
    queryFn: () => api.checkGlobalAutomation(JSON.parse(checkedDraft)),
    enabled: checkedDraft !== "",
    placeholderData: keepPreviousData,
  })
  return checkedDraft === "" ? [] : check.data?.willNotRunOn ?? []
}
