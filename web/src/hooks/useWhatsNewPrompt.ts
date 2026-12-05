/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useRunningRelease } from "@/hooks/useRunningRelease"
import { api } from "@/lib/api"
import { useQuery } from "@tanstack/react-query"

export function useWhatsNewPrompt() {
  const { data: update } = useQuery({ queryKey: ["latest-version"], queryFn: () => api.getLatestVersion(), enabled: false })
  const { release } = useRunningRelease()
  return update === null && release?.prompt ? release : undefined
}
