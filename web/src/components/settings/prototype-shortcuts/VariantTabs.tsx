/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"

import { OptionTabs } from "@/components/kit/OptionTabs"
import { Section } from "@/components/kit/Section"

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

function CommandRow({ state, row }: { state: ShortcutsPrototypeState; row: PrototypeCommandRow }) {
  return (
    <li className="group/row" {...rowFocusProps(state, row.command.id)}>
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1">
        <span className="flex min-w-20 flex-1 items-center gap-2 text-sm font-medium">
          {row.command.name}
          <ChangedMark state={state} row={row} />
        </span>
        <RowKeys state={state} row={row} />
      </div>
      <RowNotes state={state} row={row} />
    </li>
  )
}

export function VariantTabs({ state }: { state: ShortcutsPrototypeState }) {
  const [tab, setTab] = useState<PrototypeGroupId>("navigation")
  const shownRows = state.rows.filter(state.isShown)
  const shownFixed = state.fixedRows.filter(state.isFixedShown)
  const countOf = (id: PrototypeGroupId) =>
    id === "fixed-keys" ? shownFixed.length : shownRows.filter((row) => row.command.group === id).length
  const groups = state.searching
    ? PROTOTYPE_GROUPS.filter((group) => countOf(group.id) > 0)
    : PROTOTYPE_GROUPS.filter((group) => group.id === tab)

  const body = (id: PrototypeGroupId) => {
    if (id === "fixed-keys") {
      return (
        <ul className="divide-y">
          {shownFixed.map((row) => (
            <li key={row.raw.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1">
              <span className="min-w-20 flex-1 text-sm font-medium">{row.label}</span>
              <span className="text-xs text-muted-foreground max-sm:hidden">{row.scopeLabel}</span>
              <FixedKeys row={row} />
            </li>
          ))}
        </ul>
      )
    }
    const rows = shownRows.filter((row) => row.command.group === id)
    if (id !== "torrent-actions" || state.searching) {
      return <ul className="divide-y">{rows.map((row) => <CommandRow key={row.command.id} state={state} row={row} />)}</ul>
    }
    return (
      <div className="gap-x-10 @xl:columns-2">
        {TORRENT_SUBGROUPS.map((sub) => (
          <div key={sub.id} className="break-inside-avoid pb-5">
            <SubHeading className="pb-1">{sub.label}</SubHeading>
            <ul className="divide-y">
              {rows.filter((row) => row.command.subGroup === sub.id).map((row) => <CommandRow key={row.command.id} state={state} row={row} />)}
            </ul>
          </div>
        ))}
      </div>
    )
  }

  return (
    <Section
      title="Keyboard shortcuts"
      description="Pick a group, then click a key to change it."
    >
      <div className="@container space-y-4">
        <OptionTabs
          value={tab}
          onValueChange={setTab}
          label="Group"
          disabled={state.searching}
          options={PROTOTYPE_GROUPS.map((group) => ({
            value: group.id,
            label: (
              <>
                {group.label}{" "}
                <span className="tabular-nums text-muted-foreground">{countOf(group.id)}</span>
              </>
            ),
          }))}
        >
          <ShortcutToolbar state={state} placeholder="Search every group" />
        </OptionTabs>

        {groups.length === 0 && <NoMatch state={state} />}
        {groups.map((group) => (
          <div key={group.id}>
            {state.searching
              ? <SubHeading className="border-b pb-1.5" count={countOf(group.id)}>{group.label}</SubHeading>
              : <p className="pb-1 text-xs text-muted-foreground">{group.description}</p>}
            {body(group.id)}
          </div>
        ))}
      </div>
    </Section>
  )
}
