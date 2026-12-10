/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ReactNode } from "react"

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

const ROW = "group/row -mx-2 rounded-md px-2 transition-colors hover:bg-accent/40 focus-within:bg-accent/40"

function CommandRow({ state, row }: { state: ShortcutsPrototypeState; row: PrototypeCommandRow }) {
  return (
    <li className={ROW} {...rowFocusProps(state, row.command.id)}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 max-sm:min-h-10">
        <span className="flex min-w-20 flex-1 items-center gap-2 text-sm">
          <span className="truncate">{row.command.name}</span>
          <ChangedMark state={state} row={row} />
        </span>
        <RowKeys state={state} row={row} dense quiet hint="bubble" />
      </div>
      <RowNotes state={state} row={row} hint={false} />
    </li>
  )
}

function Block({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 break-inside-avoid">
      <div className="mb-1 flex items-baseline gap-2 border-b pb-1.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <span className="truncate text-xs text-muted-foreground">{description}</span>}
      </div>
      {children}
    </section>
  )
}

export function VariantSheet({ state }: { state: ShortcutsPrototypeState }) {
  const shownRows = state.rows.filter(state.isShown)
  const shownFixed = state.fixedRows.filter(state.isFixedShown)
  const rowsOf = (id: PrototypeGroupId) => shownRows.filter((row) => row.command.group === id)
  const meta = (id: PrototypeGroupId) => PROTOTYPE_GROUPS.find((group) => group.id === id)!
  const list = (rows: readonly PrototypeCommandRow[]) => (
    <ul>{rows.map((row) => <CommandRow key={row.command.id} state={state} row={row} />)}</ul>
  )
  const navigation = rowsOf("navigation")
  const instances = rowsOf("instances")
  const torrent = rowsOf("torrent-actions")
  const empty = shownRows.length === 0 && shownFixed.length === 0

  return (
    <Section
      title="Keyboard shortcuts"
      description="Click a key to change it, or + to add one."
    >
      <div className="@container space-y-6">
        <ShortcutToolbar state={state} sticky />
        {empty && <NoMatch state={state} />}

        {(navigation.length > 0 || instances.length > 0) && (
          <div className="grid gap-x-10 gap-y-6 @xl:grid-cols-2">
            {navigation.length > 0 && (
              <Block title={meta("navigation").label} description={meta("navigation").description}>{list(navigation)}</Block>
            )}
            {instances.length > 0 && (
              <Block title={meta("instances").label} description={meta("instances").description}>{list(instances)}</Block>
            )}
          </div>
        )}

        {torrent.length > 0 && (
          <Block title={meta("torrent-actions").label} description={meta("torrent-actions").description}>
            <div className="gap-x-10 pt-2 @xl:columns-2 @4xl:columns-3">
              {TORRENT_SUBGROUPS.map((sub) => {
                const subRows = torrent.filter((row) => row.command.subGroup === sub.id)
                if (subRows.length === 0) return null
                return (
                  <div key={sub.id} className="break-inside-avoid pb-4">
                    <SubHeading className="pb-1">{sub.label}</SubHeading>
                    {list(subRows)}
                  </div>
                )
              })}
            </div>
          </Block>
        )}

        {shownFixed.length > 0 && (
          <Block title={meta("fixed-keys").label} description={meta("fixed-keys").description}>
            <ul className="gap-x-10 @4xl:columns-2">
              {shownFixed.map((row) => (
                <li key={row.raw.id} className="-mx-2 flex min-h-8 break-inside-avoid flex-wrap items-center gap-x-2 px-2 max-sm:min-h-10">
                  <span className="min-w-20 flex-1 text-sm">{row.label}</span>
                  <FixedKeys row={row} />
                </li>
              ))}
            </ul>
          </Block>
        )}
      </div>
    </Section>
  )
}
