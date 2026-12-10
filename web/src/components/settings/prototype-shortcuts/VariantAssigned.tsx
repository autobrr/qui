/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronDown, ChevronUp } from "lucide-react"
import { useState } from "react"

import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import {
  GROUP_LABEL_BY_ID,
  PROTOTYPE_GROUPS,
  SUBGROUP_LABEL_BY_ID,
  type PrototypeCommandRow
} from "./commands"
import { type ShortcutsPrototypeState } from "./data"
import {
  COMMAND_COUNT,
  ChangedMark,
  FixedKeys,
  NoMatch,
  RowKeys,
  RowNotes,
  ShortcutToolbar,
  SubHeading,
  rowFocusProps
} from "./parts"

function CommandRow({ state, row, withGroup }: { state: ShortcutsPrototypeState; row: PrototypeCommandRow; withGroup: boolean }) {
  const where = row.command.subGroup
    ? `${GROUP_LABEL_BY_ID[row.command.group]} · ${SUBGROUP_LABEL_BY_ID[row.command.subGroup]}`
    : GROUP_LABEL_BY_ID[row.command.group]
  return (
    <li className="group/row" {...rowFocusProps(state, row.command.id)}>
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", withGroup ? "min-h-12 py-1.5" : "min-h-10 py-1")}>
        <span className="min-w-20 flex-1">
          <span className="flex items-center gap-2 text-sm font-medium">
            {row.command.name}
            <ChangedMark state={state} row={row} />
          </span>
          {withGroup && <span className="block text-xs text-muted-foreground">{where}</span>}
        </span>
        {!withGroup && row.command.subGroup && (
          <span className="text-xs text-muted-foreground max-sm:hidden">{SUBGROUP_LABEL_BY_ID[row.command.subGroup]}</span>
        )}
        <RowKeys state={state} row={row} />
      </div>
      <RowNotes state={state} row={row} />
    </li>
  )
}

export function VariantAssigned({ state }: { state: ShortcutsPrototypeState }) {
  const [showAll, setShowAll] = useState(false)
  const shownRows = state.rows.filter(state.isShown)
  const shownFixed = state.fixedRows.filter(state.isFixedShown)
  const holdsRow = (row: PrototypeCommandRow) => row.shortcuts.length > 0 || row.command.id === state.pinnedRowId
  const assigned = shownRows.filter(holdsRow)
  const unassigned = shownRows.filter((row) => !holdsRow(row))
  const list = (rows: readonly PrototypeCommandRow[], withGroup: boolean) => (
    <ul className="divide-y">
      {rows.map((row) => <CommandRow key={row.command.id} state={state} row={row} withGroup={withGroup} />)}
    </ul>
  )
  const empty = shownRows.length === 0 && shownFixed.length === 0

  return (
    <Section
      title="Keyboard shortcuts"
      description="Your keys show first. Search for a command to give it a key."
    >
      <div className="space-y-6">
        <ShortcutToolbar state={state} placeholder={`Search ${COMMAND_COUNT} commands by name, group, or key`} sticky />
        {empty && <NoMatch state={state} />}

        {assigned.length > 0 && (
          <div>
            <SubHeading className="border-b pb-1.5" count={assigned.length}>
              {state.searching ? "With a key" : "Your shortcuts"}
            </SubHeading>
            {list(assigned, true)}
          </div>
        )}

        {state.searching && unassigned.length > 0 && (
          <div>
            <SubHeading className="border-b pb-1.5" count={unassigned.length}>Without a key</SubHeading>
            {list(unassigned, true)}
          </div>
        )}

        {!state.searching && (
          <div className="space-y-5">
            {showAll && PROTOTYPE_GROUPS.filter((group) => group.id !== "fixed-keys").map((group) => {
              const rows = unassigned.filter((row) => row.command.group === group.id)
              if (rows.length === 0) return null
              return (
                <div key={group.id}>
                  <SubHeading className="border-b pb-1.5" count={rows.length}>{group.label}</SubHeading>
                  {list(rows, false)}
                </div>
              )
            })}
            <Button type="button" variant="outline" className="w-full" onClick={() => setShowAll((value) => !value)}>
              {showAll ? <ChevronUp /> : <ChevronDown />}
              {showAll ? "Show only commands with a key" : `Show all ${COMMAND_COUNT} commands`}
            </Button>
          </div>
        )}

        {shownFixed.length > 0 && (
          <div>
            <SubHeading className="border-b pb-1.5" count={shownFixed.length}>Fixed keys</SubHeading>
            <ul className="divide-y">
              {shownFixed.map((row) => (
                <li key={row.raw.id} className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-1">
                  <span className="min-w-20 flex-1 text-sm">{row.label}</span>
                  <span className="text-xs text-muted-foreground max-sm:hidden">{row.scopeLabel}</span>
                  <FixedKeys row={row} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Section>
  )
}
