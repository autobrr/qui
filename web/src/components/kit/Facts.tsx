/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { type ReactNode, useState } from "react"

import { CopyButton } from "@/components/ui/copy-button"
import { cn } from "@/lib/utils"

import { useFitsWidth } from "./use-fits-width"

export interface Fact {
  label: string
  value: ReactNode
  hint?: ReactNode
  mono?: boolean
  copy?: string
  copyShown?: boolean
  action?: ReactNode
}

const HOVER_ONLY = "pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100"

function isToken(fact: Fact): fact is Fact & { value: string } {
  return fact.mono === true && typeof fact.value === "string" && !/\s/.test(fact.value)
}

export function Facts({ items }: { items: readonly Fact[] }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [ruler, setRuler] = useState<HTMLDivElement | null>(null)
  const stacked = !useFitsWidth(ruler, box)

  return (
    <div ref={setBox} className="relative">
      <div aria-hidden="true" className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
        <div ref={setRuler} className="w-max">
          {items.filter(isToken).map((fact) => (
            <div key={fact.label} data-value={fact.value} className={cn("pl-48 font-mono text-13 whitespace-pre before:content-[attr(data-value)]", fact.copy && "pr-9")} />
          ))}
        </div>
      </div>
      <dl className="divide-y">
        {items.map((fact) => (
          <div key={fact.label} className="group flex flex-wrap items-start gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <dt className="-mb-1 w-44 shrink-0 text-sm text-muted-foreground max-sm:basis-full">{fact.label}</dt>
            <dd className={cn("flex min-w-0 grow items-start gap-2 max-sm:basis-full sm:min-h-5", stacked ? "basis-full" : !isToken(fact) && "sm:basis-32")}>
              <div className="min-w-0 flex-1">
                <div className={cn("[overflow-wrap:anywhere]", fact.mono ? "font-mono text-13" : "text-sm font-medium")}>{fact.value}</div>
                {fact.hint && <div className="mt-0.5 text-xs text-muted-foreground contain-inline-size">{fact.hint}</div>}
              </div>
              {fact.copy && (
                <CopyButton
                  value={fact.copy}
                  label={fact.label}
                  className={cn("relative -my-1 size-7 shrink-0 pointer-coarse:after:absolute pointer-coarse:after:-inset-2", !fact.copyShown && HOVER_ONLY)}
                />
              )}
            </dd>
            {fact.action && (
              <dd className="ml-auto flex shrink-0 gap-2 max-sm:mt-2 max-sm:basis-full max-sm:*:h-10 max-sm:*:flex-1 sm:-my-1.5">{fact.action}</dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  )
}
