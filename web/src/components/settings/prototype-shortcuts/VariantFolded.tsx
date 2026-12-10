/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"

import { Section } from "@/components/kit/Section"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"

import {
  PROTOTYPE_GROUPS,
  TORRENT_SUBGROUPS,
  type PrototypeCommandRow,
  type PrototypeGroupId
} from "./commands"
import { type ShortcutsPrototypeState } from "./data"
import {
  ChangedMark,
  FixedKeys,
  NoMatch,
  RowKeys,
  RowNotes,
  ShortcutToolbar,
  SubHeading,
  rowFocusProps
} from "./parts"

const PREVIEW_LIMIT = 4

function CommandRow({ state, row }: { state: ShortcutsPrototypeState; row: PrototypeCommandRow }) {
  return (
    <li className="group/row" {...rowFocusProps(state, row.command.id)}>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-1">
        <span className="flex min-w-20 flex-1 flex-wrap items-center gap-x-2 text-sm">
          {row.command.name}
          {row.command.slotLabel && (
            <span className={row.command.vacant ? "text-xs whitespace-nowrap text-warning" : "text-xs whitespace-nowrap text-muted-foreground"}>
              {row.command.vacant ? "No instance" : row.command.slotLabel}
            </span>
          )}
          <ChangedMark state={state} row={row} />
        </span>
        <RowKeys state={state} row={row} />
      </div>
      <RowNotes state={state} row={row} />
    </li>
  )
}

export function VariantFolded({ state }: { state: ShortcutsPrototypeState }) {
  const [open, setOpen] = useState<string[]>([])
  const shownRows = state.rows.filter(state.isShown)
  const shownFixed = state.fixedRows.filter(state.isFixedShown)
  const groups = PROTOTYPE_GROUPS.map((group) => {
    const all = state.rows.filter((row) => row.command.group === group.id)
    const rows = shownRows.filter((row) => row.command.group === group.id)
    const total = group.id === "fixed-keys" ? state.fixedRows.length : all.length
    const shown = group.id === "fixed-keys" ? shownFixed.length : rows.length
    const keys = group.id === "fixed-keys"
      ? []
      : all.flatMap((row) => row.shortcuts.filter((entry) => !entry.overriddenBy).map((entry) => state.formatKey(entry.press)))
    return { group, rows, total, shown, keys }
  }).filter((entry) => !state.searching || entry.shown > 0)
  const openIds = state.searching ? groups.map((entry) => entry.group.id) : open

  const body = (id: PrototypeGroupId, rows: readonly PrototypeCommandRow[]) => {
    if (id === "fixed-keys") {
      return (
        <ul className="divide-y">
          {shownFixed.map((row) => (
            <li key={row.raw.id} className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-1">
              <span className="min-w-20 flex-1 text-sm">{row.label}</span>
              <span className="text-xs text-muted-foreground max-sm:hidden">{row.scopeLabel}</span>
              <FixedKeys row={row} />
            </li>
          ))}
        </ul>
      )
    }
    if (id !== "torrent-actions") {
      return <ul className="divide-y">{rows.map((row) => <CommandRow key={row.command.id} state={state} row={row} />)}</ul>
    }
    return (
      <div className="@container">
        <div className="gap-x-10 @xl:columns-2">
          {TORRENT_SUBGROUPS.map((sub) => {
            const subRows = rows.filter((row) => row.command.subGroup === sub.id)
            if (subRows.length === 0) return null
            return (
              <div key={sub.id} className="break-inside-avoid pb-4">
                <SubHeading className="pb-1">{sub.label}</SubHeading>
                <ul className="divide-y">{subRows.map((row) => <CommandRow key={row.command.id} state={state} row={row} />)}</ul>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <Section
      title="Keyboard shortcuts"
      description="Open a group, then click a key to change it, or + to add one."
    >
      <div className="space-y-4">
        <ShortcutToolbar state={state} sticky />
        {groups.length === 0 ? <NoMatch state={state} /> : (
          <Accordion type="multiple" value={openIds} onValueChange={setOpen} className="rounded-lg border">
            {groups.map(({ group, rows, total, shown, keys }) => (
              <AccordionItem key={group.id} value={group.id} className="px-4">
                <AccordionTrigger className="min-w-0 items-center py-3 hover:no-underline">
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2 font-medium">
                        {group.label}
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                          {state.searching ? `${shown} of ${total}` : total}
                        </span>
                      </span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">{group.description}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 max-sm:hidden">
                      {keys.slice(0, PREVIEW_LIMIT).map((label) => (
                        <kbd key={label} className="inline-flex h-6 items-center rounded bg-muted px-1.5 font-sans text-xs font-medium">{label}</kbd>
                      ))}
                      {keys.length > PREVIEW_LIMIT && (
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">+{keys.length - PREVIEW_LIMIT}</span>
                      )}
                    </span>
                    {keys.length > 0 && (
                      <span className="text-xs font-normal tabular-nums text-muted-foreground sm:hidden">{keys.length === 1 ? "1 key" : `${keys.length} keys`}</span>
                    )}
                  </span>
                </AccordionTrigger>
                <AccordionContent className="pb-3">{body(group.id, rows)}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        )}
      </div>
    </Section>
  )
}
