/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Plus, X } from "lucide-react"

import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"

import { PROTOTYPE_GROUPS } from "./commands"
import { type ShortcutsPrototypeState } from "./data"

export function VariantToday({ state }: { state: ShortcutsPrototypeState }) {
  return (
    <>
      {PROTOTYPE_GROUPS.filter((group) => group.id !== "fixed-keys").map((group) => (
        <Section key={group.id} title={group.label} description={group.description}>
          <ul className="divide-y">
            {state.rows.filter((row) => row.command.group === group.id).map((row) => (
              <li key={row.command.id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <span className="min-w-28 flex-1 text-sm font-medium text-foreground">{row.command.name}</span>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {row.shortcuts.map((entry) => (
                      <span key={entry.shortcut} className="inline-flex h-9 items-stretch rounded-md border border-input bg-background shadow-xs dark:bg-input/30">
                        <span className="inline-flex h-full items-center rounded-l-md px-2.5 font-sans text-xs font-medium">
                          <kbd className="font-sans">{state.formatKey(entry.press)}</kbd>
                        </span>
                        <span className="inline-flex h-full w-8 items-center justify-center rounded-r-md border-l text-muted-foreground">
                          <X className="size-3.5" aria-hidden="true" />
                        </span>
                      </span>
                    ))}
                    <Button type="button" variant="outline" size="icon" aria-label={`Add shortcut for ${row.command.name}`}>
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ))}
      <Section title="Fixed keys" description="Built-in keys. The palette works everywhere; the rest work on a torrent list.">
        <ul className="divide-y">
          {state.fixedRows.map((row) => (
            <li key={row.raw.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <span className="min-w-28 flex-1 text-sm font-medium text-foreground">{row.label}</span>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {row.keyLabels.map((label) => (
                    <kbd key={label} className="inline-flex h-7 min-w-7 items-center justify-center rounded-md bg-muted px-2 font-sans text-xs font-medium text-muted-foreground">
                      {label}
                    </kbd>
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}
