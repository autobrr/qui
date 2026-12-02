/*
 * PROTOTYPE, throwaway. The one Import dialog and the Export dialog of the Workflows card.
 * Imports into Global land in the in-memory global list; imports into an instance only show the summary.
 */

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { JsonEditor } from "@/components/ui/json-editor"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api } from "@/lib/api"
import { downloadBlob } from "@/lib/csv-export"
import { toExportFormat } from "@/lib/workflow-utils"
import type { Automation, InstanceResponse } from "@/types"
import { useQueryClient } from "@tanstack/react-query"
import { Download, FileUp, Info, Upload } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { globalStore, useGlobalRules } from "./WorkflowsGlobalPrototype"
import { ImportResult, processPart, SAMPLE_FILE, type ImportLine } from "./WorkflowsImportPartsPrototype"

export type Target = "global" | number
type Mapping = Target | "skip"

const nameOf = (t: Mapping, instances: InstanceResponse[]) =>
  t === "global" ? "Global" : t === "skip" ? "Skip" : instances.find(i => i.id === t)?.name ?? String(t)

function MappingSelect({ value, onChange, instances, allowSkip }: { value: Mapping; onChange: (t: Mapping) => void; instances: InstanceResponse[]; allowSkip?: boolean }) {
  return (
    <Select value={String(value)} onValueChange={v => onChange(v === "global" || v === "skip" ? v : Number(v))}>
      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        {allowSkip && <SelectItem value="skip">Skip</SelectItem>}
        <SelectItem value="global">Global</SelectItem>
        {instances.map(i => <SelectItem key={i.id} value={String(i.id)}>{i.name}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

interface Part {
  key: string
  label: string
  source: string
  items: unknown[]
  fromFile: boolean
  defaultTarget: Mapping
}

function readParts(sources: { label: string; text: string }[], instances: InstanceResponse[]): { parts: Part[]; errors: ImportLine[] } {
  const parts: Part[] = []
  const errors: ImportLine[] = []
  const plain: Part = { key: "plain", label: "Workflows", source: "", items: [], fromFile: false, defaultTarget: "global" }
  for (const src of sources) {
    let parsed: unknown
    try {
      parsed = JSON.parse(src.text)
    } catch {
      errors.push({ source: src.label, name: src.label, status: "failed", notes: [], reason: "not valid JSON" })
      continue
    }
    const file = parsed as { quiWorkflows?: number; global?: unknown[]; instances?: { name: string; workflows: unknown[] }[] }
    if (file && typeof file === "object" && !Array.isArray(file) && file.quiWorkflows) {
      if (file.global?.length) parts.push({ key: `${src.label}#global`, label: "Global", source: src.label, items: file.global, fromFile: true, defaultTarget: "global" })
      for (const inst of file.instances ?? []) {
        const match = instances.find(i => i.name.toLowerCase() === inst.name.toLowerCase())
        parts.push({ key: `${src.label}#${inst.name}`, label: inst.name, source: src.label, items: inst.workflows, fromFile: true, defaultTarget: match ? match.id : "skip" })
      }
    } else {
      plain.items.push(...(Array.isArray(parsed) ? parsed : [parsed]))
      plain.source = plain.source ? `${plain.source}, ${src.label}` : src.label
    }
  }
  if (plain.items.length) parts.unshift(plain)
  return { parts, errors }
}

function ImportDialog({ open, onOpenChange, instances, preset }: { open: boolean; onOpenChange: (o: boolean) => void; instances: InstanceResponse[]; preset: Target | null }) {
  const queryClient = useQueryClient()
  const current = useGlobalRules()
  const [files, setFiles] = useState<{ label: string; text: string }[]>([])
  const [paste, setPaste] = useState("")
  const [into, setInto] = useState<Target>(preset ?? "global")
  const [overrides, setOverrides] = useState<Record<string, Mapping>>({})
  const [result, setResult] = useState<ImportLine[] | null>(null)

  useEffect(() => {
    if (!open) return
    setFiles([])
    setPaste("")
    setInto(preset ?? "global")
    setOverrides({})
    setResult(null)
  }, [open, preset])

  const sources = useMemo(() => [...files, ...(paste.trim() ? [{ label: "pasted JSON", text: paste }] : [])], [files, paste])
  const { parts, errors } = useMemo(() => readParts(sources, instances), [sources, instances])
  const targetOf = (p: Part): Mapping => (p.fromFile ? overrides[p.key] ?? p.defaultTarget : into)
  const plain = parts.find(p => !p.fromFile)
  const fileParts = parts.filter(p => p.fromFile)

  const onFiles = async (list: FileList | null) => {
    if (list) setFiles(await Promise.all(Array.from(list).map(async f => ({ label: f.name, text: await f.text() }))))
  }

  const run = async () => {
    const lines: ImportLine[] = [...errors]
    for (const part of parts) {
      const target = targetOf(part)
      if (target === "skip") {
        lines.push({ source: part.source, name: `${part.label} (${part.items.length} workflows)`, status: "skipped", notes: [] })
        continue
      }
      const existing = target === "global"
        ? globalStoreNames(current)
        : ((await queryClient.fetchQuery({ queryKey: ["automations", target], queryFn: () => api.listAutomations(target) })) ?? []).map(r => r.name)
      const out = processPart(part, target, nameOf(target, instances), existing, instances)
      if (target === "global") globalStore.add(out.accepted)
      lines.push(...out.lines)
    }
    setResult(lines)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{preset === null ? "Import workflows" : `Import workflows into ${nameOf(preset, instances)}`}</DialogTitle>
          <DialogDescription>Imported workflows start turned off.</DialogDescription>
        </DialogHeader>

        {result === null ? (
          <div className="min-h-0 flex-1 flex flex-col gap-4">
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <label className="cursor-pointer">
                  <FileUp className="h-4 w-4 mr-2" />Choose files
                  <input type="file" multiple accept=".json,.txt,application/json" className="hidden" onChange={e => onFiles(e.target.files)} />
                </label>
              </Button>
              <span className="text-xs text-muted-foreground truncate flex-1">{files.length ? files.map(f => f.label).join(", ") : "No files chosen"}</span>
              <Button variant="link" size="xs" onClick={() => setPaste(SAMPLE_FILE)}>Sample qui export (prototype)</Button>
            </div>
            <div className="min-h-24 flex-1 flex flex-col gap-1.5 [&_.cm-theme-none]:min-h-0 [&_.cm-theme-none]:flex-1 [&_.cm-theme-none]:flex [&_.cm-theme-none]:flex-col [&_.cm-editor]:min-h-0! [&_.cm-editor]:max-h-none! [&_.cm-editor]:flex-1 [&_.cm-editor]:overflow-hidden [&_.cm-scroller]:min-h-0 [&_.cm-scroller]:flex-1 [&_.cm-scroller]:overflow-auto! overflow-hidden">
              <Label>Or paste JSON</Label>
              <JsonEditor value={paste} onChange={setPaste} placeholder='{ "name": "...", "conditions": { ... } }' aria-label="Workflow JSON" />
            </div>
            {plain && (
              <div className="grid shrink-0 grid-cols-[1fr_14rem] items-center gap-3">
                <span className="text-sm">{plain.items.length} workflows <span className="text-muted-foreground">from {plain.source}</span></span>
                <MappingSelect value={into} onChange={t => t !== "skip" && setInto(t)} instances={instances} />
              </div>
            )}
            {fileParts.length > 0 && (
              <div className="shrink-0 space-y-2">
                <Label>Where each part goes</Label>
                <div className="rounded-lg border divide-y">
                  {fileParts.map(p => (
                    <div key={p.key} className="grid grid-cols-[1fr_14rem] items-center gap-3 px-3 py-2">
                      <span className="text-sm"><span className="font-medium">{p.label}</span> <span className="text-muted-foreground">· {p.items.length} workflows</span></span>
                      <MappingSelect value={targetOf(p)} onChange={t => setOverrides(o => ({ ...o, [p.key]: t }))} instances={instances} allowSkip />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ImportResult lines={result} />
          </div>
        )}

        {result !== null && (
          <p className="text-xs text-muted-foreground flex items-center gap-1"><Info className="h-3 w-3" />Prototype: imports into an instance are not saved. Imports into Global show up in the Global row.</p>
        )}
        <DialogFooter>
          {result === null ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={run} disabled={!parts.length && !errors.length}><Upload className="h-4 w-4 mr-2" />Import</Button>
            </>
          ) : (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const globalStoreNames = (rules: Automation[]) => rules.map(r => r.name)

function ExportDialog({ open, onOpenChange, instances }: { open: boolean; onOpenChange: (o: boolean) => void; instances: InstanceResponse[] }) {
  const queryClient = useQueryClient()
  const current = useGlobalRules()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [counts, setCounts] = useState<Record<string, number>>({})

  useEffect(() => {
    if (!open) return
    setPicked(new Set(["global", ...instances.map(i => String(i.id))]))
    Promise.all(instances.map(i => queryClient.fetchQuery({ queryKey: ["automations", i.id], queryFn: async () => (await api.listAutomations(i.id)) ?? [] })))
      .then(all => setCounts(Object.fromEntries(all.map((rules, n) => [String(instances[n].id), (rules ?? []).length]))))
  }, [open, instances, queryClient])

  const rows = [{ key: "global", name: "Global", count: current.length }, ...instances.map(i => ({ key: String(i.id), name: i.name, count: counts[String(i.id)] ?? 0 }))]
  const total = rows.filter(r => picked.has(r.key)).reduce((n, r) => n + r.count, 0)
  const filename = `qui-workflows-${new Date().toISOString().slice(0, 10)}.json`
  const sort = (rules: Automation[]) => [...rules].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map(toExportFormat)

  const download = async () => {
    const chosen = instances.filter(i => picked.has(String(i.id)))
    const lists = await Promise.all(chosen.map(i => queryClient.fetchQuery({ queryKey: ["automations", i.id], queryFn: async () => (await api.listAutomations(i.id)) ?? [] })))
    const file = {
      quiWorkflows: 1,
      ...(picked.has("global") ? { global: sort(current) } : {}),
      instances: chosen.map((i, n) => ({ name: i.name, workflows: sort(lists[n] ?? []) })),
    }
    downloadBlob(JSON.stringify(file, null, 2), filename, "application/json")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Export workflows</DialogTitle>
          <DialogDescription>One file with the workflows of every row you pick. Import reads it in any qui.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border divide-y">
          {rows.map(r => (
            <label key={r.key} className="flex items-center gap-3 px-3 py-2 cursor-pointer">
              <Checkbox
                checked={picked.has(r.key)}
                onCheckedChange={c => setPicked(s => {
                  const next = new Set(s)
                  if (c) next.add(r.key)
                  else next.delete(r.key)
                  return next
                })}
              />
              <span className="text-sm flex-1">{r.name}</span>
              <span className="text-xs text-muted-foreground">{r.count} workflows</span>
            </label>
          ))}
        </div>
        <div className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{total}</span> workflows → <span className="font-mono">{filename}</span></div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!total} onClick={download}><Download className="h-4 w-4 mr-2" />Download</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function useImportExportDialogs(instances: InstanceResponse[]) {
  const [importOpen, setImportOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [preset, setPreset] = useState<Target | null>(null)
  const openImport = (t: Target | null = null) => {
    setPreset(t)
    setImportOpen(true)
  }
  const dialogs = (
    <>
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} instances={instances} preset={preset} />
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} instances={instances} />
    </>
  )
  return { openImport, openExport: () => setExportOpen(true), dialogs }
}
