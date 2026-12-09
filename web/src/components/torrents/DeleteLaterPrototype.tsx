/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/* eslint-disable */

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { CalendarClock, ChevronLeft, ChevronRight, Clock } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Torrent } from "@/types"

export const PROTOTYPE_ON = import.meta.env.DEV

const VARIANTS = [
  { key: "A", name: "Checkbox line" },
  { key: "B", name: "Now / Later switch" },
  { key: "C", name: "Second button" },
  { key: "D", name: "Checkbox line + time-left mark" },
] as const

type VariantKey = (typeof VARIANTS)[number]["key"]

type Schedule = { days: string; ratio: string; deleteFiles: boolean }

const STORAGE_KEY = "PROTOTYPE-delete-later-variant"
const NO_CROSS_SEEDS = "qui adds no new cross-seeds for this torrent."

const listeners = new Set<() => void>()
let version = 0
let variant: VariantKey = readVariant()
const schedules = new Map<string, Schedule>()
let lastUsed = { days: "7", ratio: "1.0" }

function readVariant(): VariantKey {
  const fromUrl = new URLSearchParams(window.location.search).get("variant")
  const stored = fromUrl ?? window.sessionStorage.getItem(STORAGE_KEY)
  return VARIANTS.find(v => v.key === stored)?.key ?? "A"
}

function changed() {
  version += 1
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function useStore() {
  return useSyncExternalStore(subscribe, () => version)
}

function cycle(step: number) {
  const index = VARIANTS.findIndex(v => v.key === variant)
  variant = VARIANTS[(index + step + VARIANTS.length) % VARIANTS.length].key
  window.sessionStorage.setItem(STORAGE_KEY, variant)
  const url = new URL(window.location.href)
  url.searchParams.set("variant", variant)
  window.history.replaceState(window.history.state, "", url)
  changed()
}

export function usePrototypeVariant(): VariantKey {
  useStore()
  return variant
}

export function useScheduledHashes(hashes: string[]): string[] {
  useStore()
  return hashes.filter(hash => schedules.has(hash))
}

export function cancelScheduled(hashes: string[]) {
  hashes.forEach(hash => schedules.delete(hash))
  changed()
  toast.success(`Scheduled delete cancelled for ${hashes.length} torrent${hashes.length === 1 ? "" : "s"}. Cross-seeds are allowed again.`)
}

function describe(schedule: Schedule) {
  const parts = []
  if (schedule.days) parts.push(`after ${schedule.days} days of seeding`)
  if (schedule.ratio) parts.push(`at ratio ${schedule.ratio}`)
  return `Deletes ${parts.join(" or ")}${schedule.deleteFiles ? ", with its files" : ""}. ${NO_CROSS_SEEDS}`
}

function describeMark(schedule: Schedule, torrent: Torrent) {
  const left = schedule.days ? ` About ${daysLeft(schedule, torrent).replace("in ", "")} left.` : ""
  return `${describe(schedule)}${left} Right-click to cancel.`
}

function daysLeft(schedule: Schedule, torrent: Torrent) {
  if (!schedule.days) return `at ${schedule.ratio}`
  const left = Math.max(0, Number(schedule.days) - (torrent.seeding_time ?? 0) / 86400)
  return left < 1 ? "in < 1 d" : `in ${Math.ceil(left)} d`
}

export function ScheduledMark({ torrent }: { torrent: Torrent }) {
  useStore()
  const schedule = schedules.get(torrent.hash)
  if (!schedule) return null
  const mark = variant === "A"
    ? <Clock className="mr-1.5 h-3.5 w-3.5 shrink-0 text-warning" aria-label="Scheduled delete" />
    : (
      <Badge variant="warning" size="sm" className="mr-1.5 shrink-0">
        {variant === "B" ? [schedule.days && `${schedule.days} d`, schedule.ratio].filter(Boolean).join(" · ") : `Deletes ${daysLeft(schedule, torrent)}`}
      </Badge>
    )
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap="only">{mark}</TooltipTrigger>
      <TooltipContent>{describeMark(schedule, torrent)}</TooltipContent>
    </Tooltip>
  )
}

export function useDeleteLater(torrents: Torrent[], deleteFiles: boolean, open: boolean) {
  useStore()
  const existing = torrents.length > 0 ? schedules.get(torrents[0].hash) : undefined
  const [later, setLater] = useState(false)
  const [days, setDays] = useState(lastUsed.days)
  const [ratio, setRatio] = useState(lastUsed.ratio)

  useEffect(() => {
    if (!open) return
    setLater(Boolean(existing))
    setDays(existing?.days ?? lastUsed.days)
    setRatio(existing?.ratio ?? lastUsed.ratio)
  }, [open])

  const valid = Number(days) > 0 || Number(ratio) > 0
  const schedule = () => {
    const entry = { days: Number(days) > 0 ? days : "", ratio: Number(ratio) > 0 ? ratio : "", deleteFiles }
    const before = torrents.map(torrent => schedules.get(torrent.hash))
    torrents.forEach(torrent => schedules.set(torrent.hash, entry))
    lastUsed = { days, ratio }
    changed()
    const hashes = torrents.map(torrent => torrent.hash)
    const previous = before
    toast.success(`Delete scheduled for ${torrents.length} torrent${torrents.length === 1 ? "" : "s"}`, {
      description: describe(entry),
      action: { label: "Undo", onClick: () => {
        hashes.forEach((hash, i) => previous[i] ? schedules.set(hash, previous[i]) : schedules.delete(hash))
        changed()
      } },
    })
  }
  const cancel = () => cancelScheduled(torrents.map(torrent => torrent.hash).filter(hash => schedules.has(hash)))
  return { later, setLater, days, setDays, ratio, setRatio, valid, schedule, cancel, existing: Boolean(existing) }
}

type DeleteLater = ReturnType<typeof useDeleteLater>

function NumberField({ id, value, onChange, step, className }: { id: string; value: string; onChange: (value: string) => void; step: string; className?: string }) {
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min="0"
      step={step}
      value={value}
      onChange={event => onChange(event.target.value)}
      className={className ?? "h-8 w-20"}
    />
  )
}

function NoCrossSeedsNote() {
  return <p className="text-xs text-muted-foreground">{NO_CROSS_SEEDS}</p>
}

export function VariantACheckboxLine({ state }: { state: DeleteLater }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Checkbox id="deleteLater" checked={state.later} onCheckedChange={checked => state.setLater(checked === true)} />
        <label htmlFor="deleteLater" className="text-sm font-medium">Delete later</label>
      </div>
      {state.later && (
        <div className="ml-6 space-y-3 border-l pl-4">
          <div className="flex items-center gap-2">
            <Label size="sm" htmlFor="laterDays" className="w-28">After seeding</Label>
            <NumberField id="laterDays" value={state.days} onChange={state.setDays} step="1" />
            <span className="text-xs text-muted-foreground">days</span>
          </div>
          <div className="flex items-center gap-2">
            <Label size="sm" htmlFor="laterRatio" className="w-28">or at ratio</Label>
            <NumberField id="laterRatio" value={state.ratio} onChange={state.setRatio} step="0.1" />
            <span className="text-xs text-muted-foreground">whichever comes first</span>
          </div>
          <NoCrossSeedsNote />
        </div>
      )}
    </div>
  )
}

export function VariantBSwitch({ state }: { state: DeleteLater }) {
  return (
    <div className="space-y-3">
      <Tabs value={state.later ? "later" : "now"} onValueChange={value => state.setLater(value === "later")}>
        <TabsList className="w-full">
          <TabsTrigger value="now" className="flex-1">Delete now</TabsTrigger>
          <TabsTrigger value="later" className="flex-1">Delete later</TabsTrigger>
        </TabsList>
      </Tabs>
      {state.later && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-3">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
            Delete when it has seeded for
            <NumberField id="laterDays" value={state.days} onChange={state.setDays} step="1" className="h-8 w-16" />
            days, or reached ratio
            <NumberField id="laterRatio" value={state.ratio} onChange={state.setRatio} step="0.1" className="h-8 w-16" />
            <span className="text-muted-foreground">whichever comes first.</span>
          </p>
          <NoCrossSeedsNote />
        </div>
      )}
    </div>
  )
}

export function VariantCSecondButton({ state, onScheduled }: { state: DeleteLater; onScheduled: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" className="text-muted-foreground">
          <CalendarClock className="mr-2 h-4 w-4" />
          {state.existing ? "Change schedule…" : "Delete later…"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-3">
        <p className="text-sm font-medium">Delete later</p>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label size="sm" htmlFor="laterDays">Days seeding</Label>
            <NumberField id="laterDays" value={state.days} onChange={state.setDays} step="1" className="h-8" />
          </div>
          <div className="space-y-1">
            <Label size="sm" htmlFor="laterRatio">or ratio</Label>
            <NumberField id="laterRatio" value={state.ratio} onChange={state.setRatio} step="0.1" className="h-8" />
          </div>
        </div>
        <NoCrossSeedsNote />
        <Button
          type="button"
          className="w-full"
          disabled={!state.valid}
          onClick={() => {
            state.schedule()
            setOpen(false)
            onScheduled()
          }}
        >
          Schedule delete
        </Button>
      </PopoverContent>
    </Popover>
  )
}

export function PrototypeSwitcher() {
  useStore()
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [contenteditable]")) return
      if (event.key === "ArrowLeft") cycle(-1)
      if (event.key === "ArrowRight") cycle(1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  if (!PROTOTYPE_ON) return null
  const current = VARIANTS.find(v => v.key === variant)!
  const bar: ReactNode = (
    <div
      onPointerDown={event => event.stopPropagation()}
      style={{ pointerEvents: "auto", zIndex: 2147483647 }}
      className="fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full bg-black px-3 py-1.5 text-sm text-white shadow-2xl ring-2 ring-yellow-400"
    >
      <button type="button" aria-label="Previous variant" onClick={() => cycle(-1)}><ChevronLeft className="h-4 w-4" /></button>
      <span className="font-mono">PROTOTYPE {current.key} ({current.name}) · {schedules.size} scheduled</span>
      <button type="button" aria-label="Next variant" onClick={() => cycle(1)}><ChevronRight className="h-4 w-4" /></button>
    </div>
  )
  return createPortal(bar, document.body)
}
