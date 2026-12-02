/*
 * PROTOTYPE, throwaway. Global workflows, plus Import and Export in the card header.
 * Two variants on the Workflows tab, switched with ?variant=A|B and the bottom bar.
 * Nothing here saves to the server: global workflows live in memory.
 */

import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { Automation, InstanceResponse } from "@/types"
import { ChevronLeft, ChevronRight, Download, Globe, Info, Plus, Upload } from "lucide-react"
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { toast } from "sonner"

export type PrototypeVariant = "A" | "B"
const VARIANTS: { key: PrototypeVariant; label: string }[] = [
  { key: "A", label: "Global row inside the card" },
  { key: "B", label: "Global card above the instances" },
]

export function usePrototypeVariant(): [PrototypeVariant, (v: PrototypeVariant) => void] {
  const read = (): PrototypeVariant => (new URLSearchParams(window.location.search).get("variant") === "B" ? "B" : "A")
  const [variant, setVariantState] = useState<PrototypeVariant>(read)
  const setVariant = (v: PrototypeVariant) => {
    const url = new URL(window.location.href)
    url.searchParams.set("variant", v)
    window.history.replaceState(window.history.state, "", url)
    setVariantState(v)
  }
  return [variant, setVariant]
}

export function PrototypeSwitcher({ variant, onChange }: { variant: PrototypeVariant; onChange: (v: PrototypeVariant) => void }) {
  const index = VARIANTS.findIndex(v => v.key === variant)
  const step = (d: number) => onChange(VARIANTS[(index + d + VARIANTS.length) % VARIANTS.length].key)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return
      if (e.key === "ArrowLeft") step(-1)
      if (e.key === "ArrowRight") step(1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full border-2 border-primary bg-background px-3 py-1.5 shadow-xl">
      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></Button>
      <span className="text-sm font-medium whitespace-nowrap">PROTOTYPE {variant} · {VARIANTS[index].label}</span>
      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></Button>
    </div>
  )
}

let nextId = -100
export const newPrototypeId = () => nextId--
const cond = (field: string, operator: string, value: string) => ({ field, operator, value }) as never
let globalRules: Automation[] = [
  {
    id: -1, instanceId: 0, name: "Delete: unregistered torrents", trackerPattern: "*", enabled: true, dryRun: false, notify: true, sortOrder: 0,
    conditions: { schemaVersion: "1", delete: { enabled: true, mode: "deleteWithFilesPreserveCrossSeeds", condition: cond("IS_UNREGISTERED", "EQUAL", "true") } },
  },
  {
    id: -2, instanceId: 0, name: "Tag: no hardlinks", trackerPattern: "*", enabled: true, dryRun: false, notify: true, sortOrder: 1,
    conditions: { schemaVersion: "1", tags: [{ enabled: true, tags: ["noHL"], mode: "full", condition: cond("HARDLINK_SCOPE", "EQUAL", "none") }] },
  },
  {
    id: -3, instanceId: 0, name: "Speed limit: 10 MB/s up", trackerPattern: "*", enabled: false, dryRun: false, notify: true, sortOrder: 2,
    conditions: { schemaVersion: "1", speedLimits: { enabled: true, uploadKiB: 10240 } },
  },
]
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useGlobalRules = () => useSyncExternalStore(subscribe, () => globalRules)
export const globalStore = {
  toggle(id: number) {
    globalRules = globalRules.map(r => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    emit()
  },
  remove(id: number) {
    globalRules = globalRules.filter(r => r.id !== id)
    emit()
  },
  add(rules: Automation[]) {
    globalRules = [...globalRules, ...rules.map((r, i) => ({ ...r, sortOrder: globalRules.length + i }))]
    emit()
  },
  moveToGlobal(rule: Automation, instances: InstanceResponse[]) {
    const c = structuredClone(rule.conditions)
    let note = ""
    if (c.exportToInstance?.enabled || c.transferToInstance?.enabled) {
      if (c.exportToInstance) c.exportToInstance.enabled = false
      if (c.transferToInstance) c.transferToInstance.enabled = false
      note = " Export/Transfer to instance turned off: a global workflow can't target one instance."
    }
    const taken = new Set(globalRules.map(r => r.name.toLowerCase()))
    const name = taken.has(rule.name.toLowerCase()) ? `${rule.name} (imported)` : rule.name
    globalStore.add([{ ...rule, id: newPrototypeId(), instanceId: 0, name, conditions: c }])
    const others = instances.filter(i => i.id !== rule.instanceId).map(i => i.name)
    toast.success(`Moved "${rule.name}" to Global. It now runs on every instance.${note}`, {
      description: `Prototype: it would also leave its instance, and the editor names copies with the same name on ${others.join(", ")}.`,
    })
  },
}

export function globalRuleWarning(rule: Automation, instances: InstanceResponse[]): string | null {
  if (!JSON.stringify(rule.conditions).includes("HARDLINK_SCOPE")) return null
  const missing = instances.filter(i => !i.hasLocalFilesystemAccess).map(i => i.name)
  return missing.length ? `Won't run on: ${missing.join(", ")} (needs Local Filesystem Access)` : null
}

export function HeaderActions({ onImport, onExport }: { onImport: () => void; onExport: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={onImport}><Upload className="h-4 w-4 mr-2" />Import</Button>
      <Button variant="outline" size="sm" onClick={onExport}><Download className="h-4 w-4 mr-2" />Export</Button>
    </div>
  )
}

const FAKE_ACTIVITY = [
  { ago: "4 min ago", instance: "main", rule: "Delete: unregistered torrents", what: "deleted 2 torrents (files kept for cross-seeds)" },
  { ago: "4 min ago", instance: "14tb appslot", rule: "Delete: unregistered torrents", what: "deleted 1 torrent" },
  { ago: "19 min ago", instance: "secondary", rule: "Tag: no hardlinks", what: "tagged 7 torrents noHL" },
  { ago: "19 min ago", instance: "14tb appslot", rule: "Tag: no hardlinks", what: "skipped: needs Local Filesystem Access" },
  { ago: "1 h ago", instance: "main", rule: "Tag: no hardlinks", what: "tagged 3 torrents noHL" },
]

type RenderRule = (rule: Automation, warning: string | null) => ReactNode

function GlobalBody({ instances, renderRule, onImport }: { instances: InstanceResponse[]; renderRule: RenderRule; onImport: () => void }) {
  const rules = useGlobalRules()
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground flex items-center gap-1.5">
        <Info className="h-3.5 w-3.5 shrink-0" />
        Runs on every instance ({instances.map(i => i.name).join(", ")}), before each instance's own workflows. Where the last workflow wins, an instance's own workflow wins.
      </p>
      <div className="space-y-2">
        {rules.map(rule => <div key={rule.id}>{renderRule(rule, globalRuleWarning(rule, instances))}</div>)}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" className="flex-1" onClick={() => toast.info("Prototype: the normal workflow editor opens here and saves to Global.")}>
          <Plus className="h-4 w-4 mr-2" />Add global workflow
        </Button>
        <Button variant="outline" size="sm" onClick={onImport}><Upload className="h-4 w-4 mr-2" />Import</Button>
      </div>
      <div className="space-y-2">
        <h4 className="text-sm font-medium">Recent activity, all instances</h4>
        <div className="rounded-lg border divide-y">
          {FAKE_ACTIVITY.map((a, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="text-xs text-muted-foreground w-20 shrink-0">{a.ago}</span>
              <Badge variant="outline" size="sm" className="shrink-0">{a.instance}</Badge>
              <span className="truncate"><span className="font-medium">{a.rule}</span> · {a.what}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function GlobalBadges() {
  const rules = useGlobalRules()
  const enabled = rules.filter(r => r.enabled).length
  return (
    <>
      <Badge variant={enabled > 0 ? "success" : "outline"}>{enabled}/{rules.length} active</Badge>
      <Badge variant="success">3 today</Badge>
    </>
  )
}

export function GlobalRow({ instances, renderRule, onImport }: { instances: InstanceResponse[]; renderRule: RenderRule; onImport: () => void }) {
  return (
    <AccordionItem value="global">
      <AccordionTrigger className="px-6 py-4 hover:no-underline group">
        <div className="flex items-center justify-between w-full pr-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-medium">Global</span>
            <GlobalBadges />
          </div>
          <span className="text-xs text-muted-foreground hidden sm:block">4 minutes ago</span>
        </div>
      </AccordionTrigger>
      <AccordionContent className="px-6 pb-4">
        <GlobalBody instances={instances} renderRule={renderRule} onImport={onImport} />
      </AccordionContent>
    </AccordionItem>
  )
}

export function GlobalCard({ instances, renderRule, onImport, onExport }: { instances: InstanceResponse[]; renderRule: RenderRule; onImport: () => void; onExport: () => void }) {
  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-primary" />
              <CardTitle>Global workflows</CardTitle>
              <GlobalBadges />
            </div>
            <CardDescription>One workflow, every instance. Edit it once and every instance follows.</CardDescription>
          </div>
          <HeaderActions onImport={onImport} onExport={onExport} />
        </div>
      </CardHeader>
      <CardContent>
        <GlobalBody instances={instances} renderRule={renderRule} onImport={onImport} />
      </CardContent>
    </Card>
  )
}
