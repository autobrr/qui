/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { EmptyTilePlaceholder } from "@/components/kit/Placeholder"
import { Skeleton } from "@/components/ui/skeleton"

export function TransfersPlaceholder() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-9 w-96 max-w-full" />
      <EmptyTilePlaceholder chunks={9} />
    </div>
  )
}
