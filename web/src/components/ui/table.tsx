/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import * as React from "react"

import { cn } from "@/lib/utils"

const StickyHeaderContext = React.createContext(false)

type TableProps = React.ComponentProps<"table"> & {
  stickyHeader?: boolean
  containerClassName?: string
}

function Table({ className, stickyHeader, containerClassName, ...props }: TableProps) {
  return (
    <StickyHeaderContext.Provider value={Boolean(stickyHeader)}>
      <div
        data-slot="table-container"
        className={cn(
          "relative w-full",
          stickyHeader ? "overflow-auto overscroll-y-none" : "overflow-x-auto",
          containerClassName
        )}
      >
        <table
          data-slot="table"
          className={cn("w-full caption-bottom text-sm", className)}
          {...props}
        />
      </div>
    </StickyHeaderContext.Provider>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  const stickyHeader = React.useContext(StickyHeaderContext)

  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-b",
        stickyHeader && "sticky top-0 z-10 bg-background",
        className
      )}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors",
        className
      )}
      {...props}
    />
  )
}

const pinEndClass =
  "sticky right-0 bg-card [tr:hover>&]:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))] [tr[data-state=selected]>&]:bg-muted"

type PinEndProps = {
  pinEnd?: boolean
}

function TableHead({ className, pinEnd, ...props }: React.ComponentProps<"th"> & PinEndProps) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        pinEnd && pinEndClass,
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, pinEnd, ...props }: React.ComponentProps<"td"> & PinEndProps) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        pinEnd && pinEndClass,
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-sm", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
