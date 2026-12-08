/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { ReactNode } from "react"

export function PairedTableCard({ children }: { children: ReactNode }) {
  return <Card className="row-span-2 grid grid-cols-1 grid-rows-subgrid gap-0 overflow-hidden pt-4 pb-4 sm:pt-6">{children}</Card>
}

interface TableCardHeaderProps {
  title: ReactNode
  description: ReactNode
  children?: ReactNode
}

export function TableCardHeader({ title, description, children }: TableCardHeaderProps) {
  return (
    <CardHeader className="content-start gap-x-0 px-4 pb-4 has-data-[slot=card-action]:grid-cols-[auto_1fr] sm:px-6">
      <CardTitle className="col-start-1 flex items-center gap-1.5 @3xl/card-header:min-h-9">{title}</CardTitle>
      <CardDescription className="col-span-full row-start-2">{description}</CardDescription>
      {children && (
        <CardAction className="col-start-1 col-end-3 row-span-1 row-start-3 min-w-0 justify-self-stretch pt-2.5 @3xl/card-header:col-start-2 @3xl/card-header:row-start-1 @3xl/card-header:pt-0 @3xl/card-header:pl-6 @3xl/card-header:*:justify-end">
          {children}
        </CardAction>
      )}
    </CardHeader>
  )
}
