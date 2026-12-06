/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"
import { useState, type ReactNode } from "react"

import { useFitsWidth } from "./use-fits-width"

export interface OptionTab<V extends string> {
  value: V
  label: ReactNode
}

interface OptionTabsProps<V extends string> {
  value: V
  onValueChange: (value: V) => void
  label: string
  options: readonly OptionTab<V>[]
  disabled?: boolean
  phoneDropdown?: boolean
  children?: ReactNode
}

export function OptionTabs<V extends string>({ value, onValueChange, label, options, disabled, phoneDropdown = false, children }: OptionTabsProps<V>) {
  const [row, setRow] = useState<HTMLDivElement | null>(null)
  const [ruler, setRuler] = useState<HTMLDivElement | null>(null)
  const phone = useIsPhone()
  const fits = useFitsWidth(ruler, row) && !(phoneDropdown && phone)
  const pick = (raw: string) => {
    const picked = options.find(option => option.value === raw)
    if (picked) onValueChange(picked.value)
  }

  return (
    <div ref={setRow} className="relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div
        aria-hidden={!fits}
        inert={!fits}
        className={fits ? "min-w-0 max-w-full" : "pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"}
      >
        <div ref={setRuler} className="w-max">
          <Tabs value={value} onValueChange={pick}>
            <TabsList aria-label={label}>
              {options.map(option => (
                <TabsTrigger key={option.value} value={option.value} disabled={disabled} className="gap-1.5 px-3">
                  {option.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>
      {!fits && (
        <Select value={value} onValueChange={pick} disabled={disabled}>
          <SelectTrigger aria-label={label} className={cn("max-sm:w-full", phoneDropdown && phone && "min-h-11")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(option => <SelectItem key={option.value} value={option.value} className={cn(phoneDropdown && phone && "min-h-11")}>{option.label}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {children && <div className="flex min-w-0 grow basis-64 items-center gap-2">{children}</div>}
    </div>
  )
}
