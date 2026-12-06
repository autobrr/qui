/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TablePlaceholder, TextPlaceholder } from "@/components/kit/Placeholder"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"

const PAIRS = "grid gap-x-10 gap-y-4 md:grid-cols-2"
const ROWS = [0, 1, 2, 3]

export function BackupSettingsPlaceholder() {
  return (
    <div aria-busy="true" className="space-y-6">
      <div className={PAIRS}>
        {ROWS.map((row) => (
          <div key={row} className="flex h-[1.15rem] items-center justify-between gap-3">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-[1.15rem] w-8 rounded-full" />
          </div>
        ))}
      </div>
      <Separator />
      <div className="space-y-4">
        <div className="space-y-1">
          <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-36" /></div>
          <div className="flex h-4 items-center"><Skeleton className="h-3 w-72 max-w-full" /></div>
        </div>
        <div className={PAIRS}>
          {ROWS.map((row) => (
            <div key={row} className="flex h-8 items-center gap-3">
              <div className="flex-1"><Skeleton className="h-3.5 w-16" /></div>
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-[1.15rem] w-8 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function BackupsPlaceholder() {
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle><Skeleton className="h-4 w-32" /></CardTitle>
          <CardDescription className="flex flex-wrap gap-x-6 gap-y-1">
            <TextPlaceholder chunks={3} />
            <TextPlaceholder chunks={7} />
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <BackupSettingsPlaceholder />
        </CardContent>
        <CardFooter className="flex flex-col-reverse gap-3 border-t sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-9 w-46" />
            <Skeleton className="h-9 w-36" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-9 w-55" />
            <Skeleton className="h-9 w-36" />
          </div>
        </CardFooter>
      </Card>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <CardTitle><Skeleton className="h-4 w-28" /></CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-8 w-27" />
              <Skeleton className="h-8 w-44" />
              <Skeleton className="h-8 w-42" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <TablePlaceholder rows={5} columns={7} />
          <div className="flex justify-end gap-2 pt-4">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-18" />
          </div>
        </CardContent>
      </Card>
    </>
  )
}
