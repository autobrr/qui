/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { BottomSheet } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { SearchInput } from "@/components/ui/SearchInput"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { cn, formatCount } from "@/lib/utils"
import { useId, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

export interface ChecklistOption {
  value: string
  label: string
  detail?: string
  note?: { text: string; tone: "destructive" | "warning" }
  count?: number
}

interface ChecklistPickerProps {
  trigger: ReactNode
  title: string
  options: ChecklistOption[]
  selected: ReadonlySet<string>
  onChange: (selected: Set<string>) => void
}

const FILTER_FROM = 12

export function ChecklistPicker({ trigger, title, options, selected, onChange }: ChecklistPickerProps) {
  const { t } = useTranslation("search")
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const changeOpen = (next: boolean) => {
    if (next) setFilter("")
    setOpen(next)
  }
  const allSelected = options.every(option => selected.has(option.value))
  const toggleAll = (
    <Button
      type="button"
      variant="ghost"
      size={isMobile ? "sm" : "xs"}
      className="shrink-0 text-muted-foreground"
      onClick={() => onChange(allSelected ? new Set() : new Set(options.map(option => option.value)))}
    >
      {allSelected ? t("picker.none") : t("picker.all")}
    </Button>
  )
  const filterField = options.length >= FILTER_FROM && (
    <SearchInput
      value={filter}
      onChange={event => setFilter(event.target.value)}
      onClear={() => setFilter("")}
      placeholder={t("picker.filter")}
      aria-label={t("picker.filter")}
      className={isMobile ? "h-10" : "h-8"}
    />
  )
  const list = <OptionList options={options} selected={selected} onChange={onChange} filter={filter} touch={isMobile} />

  if (isMobile) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={changeOpen}
        trigger={trigger}
        title={title}
        headerAction={toggleAll}
        pinned={filterField || undefined}
        footer={<Button type="button" size="lg" className="w-full" onClick={() => setOpen(false)}>{t("picker.done")}</Button>}
      >
        {list}
      </BottomSheet>
    )
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-60 flex-col p-0">
        <div className="flex items-center gap-2 border-b py-1 pr-1 pl-3">
          <p className="min-w-0 flex-1 truncate text-sm font-medium">{title}</p>
          {toggleAll}
        </div>
        {filterField && <div className="px-2 pt-2">{filterField}</div>}
        {list}
      </PopoverContent>
    </Popover>
  )
}

interface OptionListProps {
  options: ChecklistOption[]
  selected: ReadonlySet<string>
  onChange: (selected: Set<string>) => void
  filter: string
  touch: boolean
}

function OptionList({ options, selected, onChange, filter, touch }: OptionListProps) {
  const { t } = useTranslation("search")
  const id = useId()
  const needle = filter.trim().toLowerCase()
  const shown = needle ? options.filter(option => option.label.toLowerCase().includes(needle)) : options

  const toggle = (value: string) => {
    const next = new Set(selected)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    onChange(next)
  }

  return (
    <ul className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", touch ? "-mx-2 py-1" : "p-1")}>
      {shown.map(option => {
        const optionId = `${id}-${option.value}`
        return (
          <li key={option.value}>
            <label
              htmlFor={optionId}
              className={cn("flex cursor-pointer items-center gap-2.5 rounded-sm px-2 text-sm hover:bg-accent/60", touch ? "min-h-11" : "h-8")}
            >
              <Checkbox id={optionId} checked={selected.has(option.value)} onCheckedChange={() => toggle(option.value)} />
              <TruncatedText className="min-w-0 flex-1" openOnTap={false}>{option.label}</TruncatedText>
              {option.note && <span className={cn("shrink-0 text-xs", option.note.tone === "destructive" ? "text-destructive" : "text-warning")}>{option.note.text}</span>}
              {option.detail && <span className="shrink-0 text-xs text-muted-foreground">{option.detail}</span>}
              {option.count !== undefined && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatCount(option.count)}</span>}
            </label>
          </li>
        )
      })}
      {shown.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">{t("picker.noMatch")}</li>}
    </ul>
  )
}
