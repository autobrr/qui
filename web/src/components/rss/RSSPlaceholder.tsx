/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListPlaceholder } from "@/components/kit/Placeholder"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

const TREE_WIDTHS = ["w-32", "w-40", "w-24", "w-36", "w-28", "w-44", "w-32"] as const

export function FeedsPlaceholder() {
  return (
    <div aria-busy="true" className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-[280px_1fr]">
      <Card className="flex min-h-0 flex-col">
        <CardHeader className="shrink-0 py-0">
          <Skeleton className="h-4 w-16" />
        </CardHeader>
        <CardContent className="space-y-1 px-3 pt-0">
          {TREE_WIDTHS.map((width, row) => (
            <div key={row} className="flex h-8 items-center gap-2 px-2">
              <Skeleton className="size-3.5 shrink-0" />
              <div className={width}><Skeleton className="h-3.5 w-full" /></div>
              <Skeleton className="ml-auto h-3 w-5" />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card className="flex min-h-0 flex-col max-lg:hidden">
        <CardHeader className="shrink-0 py-0">
          <Skeleton className="h-4 w-40" />
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          <Skeleton className="h-8 w-full" />
          <ListPlaceholder rows={6} />
        </CardContent>
      </Card>
    </div>
  )
}

const TOOLBAR_WIDTHS = { feeds: ["w-28", "w-28", "w-24"], rules: ["w-28", "w-24"] } as const

export function InstanceControlsPlaceholder() {
  return (
    <>
      <Skeleton className="h-9 w-[240px] shrink-0" />
      <Skeleton className="size-9 shrink-0" />
    </>
  )
}

export function ToolbarPlaceholder({ tab }: { tab: "feeds" | "rules" }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {TOOLBAR_WIDTHS[tab].map((width, button) => <div key={button} className={width}><Skeleton className="h-8 w-full" /></div>)}
    </div>
  )
}

export function RulesPlaceholder() {
  return <ListPlaceholder rows={4} />
}
