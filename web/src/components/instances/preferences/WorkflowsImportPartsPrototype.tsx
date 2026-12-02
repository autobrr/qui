/*
 * PROTOTYPE, throwaway. Turns one part of an import into workflows for its target, and shows the result.
 */

import type { Automation, InstanceResponse } from "@/types"
import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from "lucide-react"
import { newPrototypeId } from "./WorkflowsGlobalPrototype"

export interface ImportLine {
  source: string
  name: string
  status: "imported" | "renamed" | "failed" | "skipped"
  target?: string
  newName?: string
  notes: string[]
  reason?: string
}

const del = (field: string) => ({ schemaVersion: "1", delete: { enabled: true, mode: "delete", condition: { field, operator: "EQUAL", value: "true" } } })

export const SAMPLE_FILE = JSON.stringify({
  quiWorkflows: 1,
  global: [
    { _slug: "delete-unregistered", name: "Delete: unregistered torrents", trackerPattern: "*", conditions: del("IS_UNREGISTERED") },
    { name: "Export old seeds to backup box", trackerPattern: "*", conditions: { schemaVersion: "1", exportToInstance: { enabled: true, targetInstanceId: 9, savePath: "/data/backup" } } },
  ],
  instances: [
    {
      name: "main",
      workflows: [
        { name: "Delete: unregistered torrents", trackerPattern: "*", conditions: del("IS_UNREGISTERED") },
        { name: "Up limit: big ratio", trackerPattern: "*", conditions: { schemaVersion: "1", speedLimits: { enabled: true, uploadKiB: 20480 } } },
      ],
    },
    { name: "secondary", workflows: [{ name: "Broken rule from an old blog post" }] },
    { name: "hbd 8TB", workflows: [{ name: "Tag: Tier1", trackerPattern: "*", conditions: { schemaVersion: "1", tags: [{ enabled: true, tags: ["tier1"], mode: "full" }] } }] },
  ],
}, null, 2)

export function processPart(
  part: { source: string; items: unknown[] },
  target: "global" | number,
  targetLabel: string,
  existingNames: string[],
  instances: InstanceResponse[],
) {
  const lines: ImportLine[] = []
  const accepted: Automation[] = []
  const taken = new Set(existingNames.map(n => n.toLowerCase()))
  const line = (l: Omit<ImportLine, "source" | "target">) => lines.push({ ...l, source: part.source, target: targetLabel })
  for (const raw of part.items) {
    if (typeof raw !== "object" || raw === null) {
      line({ name: "?", status: "failed", notes: [], reason: "expected a workflow object" })
      continue
    }
    const item = structuredClone(raw) as Record<string, unknown>
    const name = typeof item.name === "string" ? item.name.trim() : ""
    if (!name) {
      line({ name: "(no name)", status: "failed", notes: [], reason: "missing 'name'" })
      continue
    }
    if (typeof item.conditions !== "object" || item.conditions === null) {
      line({ name, status: "failed", notes: [], reason: "missing 'conditions'" })
      continue
    }
    const notes = Object.keys(item).filter(k => k.startsWith("_")).map(k => `ignored ${k}`)
    const c = item.conditions as Automation["conditions"]
    for (const key of ["exportToInstance", "transferToInstance"] as const) {
      const action = c[key]
      if (!action?.enabled) continue
      const label = key === "exportToInstance" ? "Export to instance" : "Transfer to instance"
      if (target === "global") {
        action.enabled = false
        notes.push(`${label} turned off: a global workflow can't target one instance`)
      } else if (action.targetInstanceId === target || !instances.some(i => i.id === action.targetInstanceId)) {
        action.enabled = false
        notes.push(`${label} turned off: pick the target again`)
      }
    }
    let finalName = name
    if (taken.has(name.toLowerCase())) {
      finalName = `${name} (imported)`
      for (let n = 2; taken.has(finalName.toLowerCase()); n++) finalName = `${name} (imported ${n})`
    }
    taken.add(finalName.toLowerCase())
    line({ name, status: finalName === name ? "imported" : "renamed", newName: finalName, notes })
    accepted.push({
      id: newPrototypeId(), instanceId: 0, name: finalName, trackerPattern: typeof item.trackerPattern === "string" ? item.trackerPattern : "*",
      conditions: c, enabled: false, dryRun: false, notify: true, sortOrder: 0,
    })
  }
  return { lines, accepted }
}

function LineIcon({ l }: { l: ImportLine }) {
  if (l.status === "failed") return <XCircle className="h-4 w-4 mt-0.5 text-destructive shrink-0" />
  if (l.status === "skipped") return <MinusCircle className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
  if (l.notes.some(n => n.includes("turned off"))) return <AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" />
  return <CheckCircle2 className="h-4 w-4 mt-0.5 text-success shrink-0" />
}

export function ImportResult({ lines }: { lines: ImportLine[] }) {
  const ok = lines.filter(l => l.status === "imported" || l.status === "renamed").length
  const failed = lines.filter(l => l.status === "failed").length
  const skipped = lines.filter(l => l.status === "skipped").length
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="font-medium">{ok} imported</span>
        {failed > 0 && <>, <span className="text-destructive font-medium">{failed} failed</span></>}
        {skipped > 0 && <>, {skipped} parts skipped</>}. Imported workflows stay off until you turn them on.
      </p>
      <div className="max-h-80 overflow-y-auto rounded-lg border divide-y">
        {lines.map((l, i) => (
          <div key={i} className="flex items-start gap-2 p-2.5 text-sm">
            <LineIcon l={l} />
            <div className="min-w-0 space-y-0.5 flex-1">
              <div className="font-medium truncate">{l.status === "renamed" ? <>{l.name} → {l.newName}</> : l.name}</div>
              {l.status === "failed" && <div className="text-xs text-destructive">Failed: {l.reason}</div>}
              {l.status === "skipped" && <div className="text-xs text-muted-foreground">Skipped: no target picked</div>}
              {l.notes.map(n => <div key={n} className="text-xs text-muted-foreground">{n}</div>)}
            </div>
            {l.target && <span className="text-xs text-muted-foreground shrink-0">→ {l.target}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}
