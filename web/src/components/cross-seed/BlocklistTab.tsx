/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Ban, Copy, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { crossSeedBlocklistQuery } from "@/components/cross-seed/blocklist-query"
import { Editor } from "@/components/kit/Editor"
import { Field } from "@/components/kit/Field"
import { ResourceList } from "@/components/kit/ResourceList"
import { Section } from "@/components/kit/Section"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TrackerIconImage } from "@/components/ui/tracker-icon"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useTrackerCustomizations } from "@/hooks/useTrackerCustomizations"
import { useTrackerIcons } from "@/hooks/useTrackerIcons"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { patchCache } from "@/lib/optimistic"
import { buildTrackerCustomizationLookup, resolveTrackerDisplay } from "@/lib/tracker-customizations"
import { copyTextToClipboard } from "@/lib/utils"
import type { CrossSeedBlocklistEntry, Instance } from "@/types"

interface BlocklistTabProps {
  instances: Instance[]
}

type BlocklistPayload = { instanceId: number; infoHash: string; note?: string }

type SaveVariables = { payload: BlocklistPayload; edit: boolean }

type EditorState = { mode: "closed" } | { mode: "add" } | { mode: "edit"; entry: CrossSeedBlocklistEntry }

const infoHashRegex = /^[a-f0-9]{40}$|^[a-f0-9]{64}$/

const blocklistKey = crossSeedBlocklistQuery.queryKey

function sameEntry(entry: CrossSeedBlocklistEntry, other: Pick<CrossSeedBlocklistEntry, "instanceId" | "infoHash">): boolean {
  return entry.instanceId === other.instanceId && entry.infoHash === other.infoHash
}

function withBlocklistEntry(entries: CrossSeedBlocklistEntry[], payload: BlocklistPayload): CrossSeedBlocklistEntry[] {
  const existing = entries.find((entry) => sameEntry(entry, payload))
  if (existing) return entries.map((entry) => entry === existing ? { ...entry, note: payload.note } : entry)
  return [{ instanceId: payload.instanceId, infoHash: payload.infoHash, note: payload.note, createdAt: new Date().toISOString() }, ...entries]
}

export function BlocklistTab({ instances }: BlocklistTabProps) {
  const { t } = useTranslation("crossseed")
  const queryClient = useQueryClient()
  const { formatDate } = useDateTimeFormatters()
  const { data: trackerCustomizations } = useTrackerCustomizations()
  const { data: trackerIcons } = useTrackerIcons()
  const incognito = useIncognito()
  const trackerLookup = useMemo(() => buildTrackerCustomizationLookup(trackerCustomizations), [trackerCustomizations])

  const [instanceId, setInstanceId] = useState<number | null>(null)
  const [editor, setEditor] = useState<EditorState>({ mode: "closed" })
  const [editorSession, setEditorSession] = useState(0)

  if (!instances.some((instance) => instance.id === instanceId)) {
    const fallbackId = instances[0]?.id ?? null
    if (fallbackId !== instanceId) {
      setInstanceId(fallbackId)
    }
  }

  const blocklistQuery = useQuery(crossSeedBlocklistQuery)
  const entries = useMemo(() => (blocklistQuery.data ?? []).filter((entry) => entry.instanceId === instanceId), [blocklistQuery.data, instanceId])

  const saveMutation = useMutation({
    mutationFn: ({ payload }: SaveVariables) => api.addCrossSeedBlocklist(payload),
    onMutate: ({ payload }) => patchCache<CrossSeedBlocklistEntry[]>(queryClient, blocklistKey, (all) => withBlocklistEntry(all, payload)),
    onError: (error: Error, { edit }, rollback) => {
      rollback?.()
      toast.error(t(edit ? "blocklist.toast.noteSaveFailed" : "blocklist.toast.addFailed"), { description: incognito.reason(error.message) })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: blocklistKey }),
  })

  const deleteMutation = useMutation({
    mutationFn: (entry: CrossSeedBlocklistEntry) => api.deleteCrossSeedBlocklist(entry.instanceId, entry.infoHash),
    onMutate: (entry) => patchCache<CrossSeedBlocklistEntry[]>(queryClient, blocklistKey, (all) => all.filter((other) => !sameEntry(other, entry))),
    onError: (error: Error, _entry, rollback) => {
      rollback?.()
      toast.error(t("blocklist.toast.removeFailed"), { description: incognito.reason(error.message) })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: blocklistKey }),
  })

  const save = (payload: BlocklistPayload) => {
    const edit = editor.mode === "edit"
    setEditor({ mode: "closed" })
    saveMutation.mutate({ payload, edit })
  }

  const openEditor = (next: EditorState) => {
    setEditorSession((session) => session + 1)
    setEditor(next)
  }

  const copyHash = async (hash: string) => {
    await copyTextToClipboard(hash)
    toast.success(t("blocklist.toast.hashCopied"))
  }

  const describe = (entry: CrossSeedBlocklistEntry) => {
    const name = entry.torrentName ? incognito.torrentName({ hash: entry.infoHash, name: entry.torrentName }) : ""
    const tracker = incognito.tracker(entry.tracker ?? "")
    const trackerName = tracker && !incognito.on ? resolveTrackerDisplay(tracker, trackerLookup).displayName : tracker
    return { name, tracker, trackerName }
  }

  if (instances.length === 0) {
    return <Section title={t("blocklist.sectionTitle")} description={t("blocklist.noInstancesDescription")} />
  }

  const instanceName = instances.find((instance) => instance.id === instanceId)?.name ?? ""

  return (
    <>
      <Section
        title={t("blocklist.sectionTitle")}
        description={t("blocklist.sectionDescription")}
        actions={
          <>
            {instances.length > 1 && (
              <Select value={instanceId?.toString() ?? ""} onValueChange={(value) => setInstanceId(Number(value))}>
                <SelectTrigger size="sm" aria-label={t("blocklist.instanceLabel")} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {instances.map((instance) => (
                    <SelectItem key={instance.id} value={instance.id.toString()}>{instance.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button variant="outline" size="sm" onClick={() => openEditor({ mode: "add" })}>
              <Plus />
              {t("blocklist.blockHash")}
            </Button>
          </>
        }
        queries={[blocklistQuery]}
      >
        <div>
          <ResourceList
            label={t("blocklist.sectionTitle")}
            items={entries}
            itemKey={(entry) => `${entry.instanceId}-${entry.infoHash}`}
            row={(entry) => {
              const { name, tracker, trackerName } = describe(entry)
              return {
                title: name || incognito.hash(entry.infoHash),
                icon: tracker ? <TrackerIconImage tracker={tracker} trackerIcons={trackerIcons} /> : Ban,
                meta: [
                  ...(trackerName ? [trackerName] : []),
                  ...(entry.note ? [<span key="note" className="text-foreground/80">{entry.note}</span>] : []),
                  t("blocklist.blockedAt", { date: formatDate(new Date(entry.createdAt)) }),
                ],
                onOpen: () => openEditor({ mode: "edit", entry }),
                actions: [
                  { label: t("blocklist.copyHash"), icon: Copy, onSelect: () => copyHash(entry.infoHash) },
                  {
                    label: t("blocklist.remove"),
                    icon: Trash2,
                    destructive: true,
                    onSelect: () => deleteMutation.mutate(entry),
                    confirm: {
                      title: t("blocklist.removeDialog.title"),
                      description: t("blocklist.removeDialog.description", { name: name || incognito.hash(entry.infoHash), instance: instanceName }),
                      confirmLabel: t("blocklist.remove"),
                    },
                  },
                ],
              }
            }}
            empty={{
              title: t("blocklist.emptyTitle"),
              description: t("blocklist.emptyDescription"),
              onAdd: () => openEditor({ mode: "add" }),
            }}
          />
        </div>
      </Section>
      <BlocklistEditor
        key={editorSession}
        state={editor}
        instances={instances}
        defaultInstanceId={instanceId}
        entryName={editor.mode === "edit" ? describe(editor.entry).name : ""}
        onClose={() => setEditor({ mode: "closed" })}
        onSave={save}
      />
    </>
  )
}

interface BlocklistEditorProps {
  state: EditorState
  instances: Instance[]
  defaultInstanceId: number | null
  entryName: string
  onClose: () => void
  onSave: (payload: BlocklistPayload) => void
}

function BlocklistEditor({ state, instances, defaultInstanceId, entryName, onClose, onSave }: BlocklistEditorProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const entry = state.mode === "edit" ? state.entry : null
  const [instanceId, setInstanceId] = useState(entry?.instanceId ?? defaultInstanceId)
  const [infoHash, setInfoHash] = useState(entry?.infoHash ?? "")
  const [note, setNote] = useState(entry?.note ?? "")
  const [hashError, setHashError] = useState<string | undefined>()

  const submit = () => {
    const hash = infoHash.trim().toLowerCase()
    if (!infoHashRegex.test(hash)) {
      setHashError(t("blocklist.toast.invalidInfohash"))
      return
    }
    if (!instanceId) return
    onSave({ instanceId, infoHash: hash, note: note.trim() || undefined })
  }

  return (
    <Editor
      open={state.mode !== "closed"}
      onOpenChange={(open) => !open && onClose()}
      title={t(entry ? "blocklist.editDialog.title" : "blocklist.addDialog.title")}
      description={entry ? (
        <span className="block space-y-0.5 [overflow-wrap:anywhere]">
          {entryName && <span className="block">{entryName}</span>}
          <span className="block font-mono text-xs">{incognito.hash(entry.infoHash)}</span>
        </span>
      ) : t("blocklist.addDialog.description")}
      submitLabel={t(entry ? "blocklist.editDialog.save" : "blocklist.addDialog.submit")}
      onSubmit={submit}
    >
      {!entry && instances.length > 1 && (
        <Field label={t("blocklist.instanceLabel")}>
          {(control) => (
            <Select value={instanceId?.toString() ?? ""} onValueChange={(value) => setInstanceId(Number(value))}>
              <SelectTrigger {...control} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {instances.map((instance) => (
                  <SelectItem key={instance.id} value={instance.id.toString()}>{instance.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      )}
      {!entry && (
        <Field label={t("blocklist.infohashLabel")} error={hashError}>
          <Input
            value={infoHash}
            placeholder={t("blocklist.infohashPlaceholder")}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={(event) => {
              setInfoHash(event.target.value)
              setHashError(undefined)
            }}
          />
        </Field>
      )}
      <Field label={t("blocklist.noteLabel")}>
        <Input value={note} placeholder={t("blocklist.notePlaceholder")} autoComplete="off" onChange={(event) => setNote(event.target.value)} />
      </Field>
    </Editor>
  )
}
