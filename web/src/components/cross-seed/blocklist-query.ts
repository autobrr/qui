/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"

export const crossSeedBlocklistQuery = {
  queryKey: ["cross-seed", "blocklist"] as const,
  queryFn: () => api.listCrossSeedBlocklist(),
}
