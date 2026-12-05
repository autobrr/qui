/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getShareSettings, shareSettingsQueryKey } from "@/lib/shares-api"

export const shareSettingsQueryOptions = { queryKey: shareSettingsQueryKey, queryFn: getShareSettings }
