/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useCallback, useEffect, useRef, useState } from "react"

import { useForm, useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertCircle, ChevronDown, Info } from "lucide-react"
import { toast } from "sonner"
import { z } from "zod"

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from "@/components/ui/collapsible"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { instancesQuery } from "@/hooks/useInstances"
import { instanceTrackersQueryOptions, useInstanceTrackers } from "@/hooks/useInstanceTrackers"
import { usePathAutocomplete } from "@/hooks/usePathAutocomplete"
import { useQBittorrentAppInfo } from "@/hooks/useQBittorrentAppInfo"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { useIncognitoInput } from "@/lib/incognito/useIncognitoInput"
import { cn } from "@/lib/utils"
import type { TorrentCreationParams } from "@/types"

import { useTranslation } from "react-i18next"

import { getPieceSizeOptions, TorrentPieceSize, type TorrentPieceSizeValue } from "./piece-size"
import { announceHost, DEFAULT_CREATOR_VALUES, hasFilterConflict, parseCreatorLines, type TrackerDraft } from "./torrent-creator-fields"
import { TorrentCreatorPresets } from "./TorrentCreatorPresets"
import { TorrentCreatorTrackers } from "./TorrentCreatorTrackers"

const torrentFilePathSchema = z.string().trim().refine(
  (value) => value === "" || (!value.endsWith("/") && !value.endsWith("\\"))
)

interface PathSuggestionsProps {
  suggestions: string[]
  highlightedIndex: number
  onSelect: (entry: string) => void
  listRef: React.RefObject<HTMLDivElement | null>
}

function PathSuggestions({ suggestions, highlightedIndex, onSelect, listRef }: PathSuggestionsProps): React.ReactNode {
  if (suggestions.length === 0) return null

  return (
    <div className="relative">
      <div ref={listRef} className="absolute z-50 mt-1 left-0 right-0 rounded-md border bg-popover text-popover-foreground shadow-md">
        <div className="max-h-55 overflow-y-auto py-1">
          {suggestions.map((entry, idx) => (
            <button
              key={entry}
              type="button"
              className={cn(
                "w-full px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground",
                highlightedIndex === idx? "bg-accent text-accent-foreground": "hover:bg-accent/70"
              )}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSelect(entry)}
            >
              <TruncatedText className="block text-left" openOnTap={false}>{entry}</TruncatedText>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

const FORM_ID = "torrent-creator-form"

function matchingActiveURLs(urlsByHost: Record<string, string[]>, host: string): string[] {
  const direct = urlsByHost[host] ?? urlsByHost[host.toLowerCase()]
  if (direct?.length) return direct
  const target = host.toLowerCase()
  return Object.values(urlsByHost)
    .flat()
    .filter((url) => announceHost(url).toLowerCase() === target)
}

interface PieceSizeSelectProps {
  id: string
  label: string
  defaultLabel: string
  value: TorrentPieceSizeValue
  onChange: (value: TorrentPieceSizeValue) => void
}

function PieceSizeSelect({ id, label, defaultLabel, value, onChange }: PieceSizeSelectProps) {
  const options = getPieceSizeOptions()
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={(size) => onChange(options.find((option) => option.value === size)?.value ?? TorrentPieceSize.Auto)}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={TorrentPieceSize.Auto}>{defaultLabel}</SelectItem>
          {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

interface TorrentCreatorDialogProps {
  instanceId: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowTasks?: () => void
}

export function TorrentCreatorDialog(props: TorrentCreatorDialogProps) {
  return <TorrentCreatorForm key={props.instanceId} {...props} />
}

function TorrentCreatorForm({ instanceId, open, onOpenChange, onShowTasks }: TorrentCreatorDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [error, setError] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const trackerId = useRef(0)
  const lookupSession = useRef(0)
  const lookupRun = useRef(0)
  const queryClient = useQueryClient()

  const { versionInfo } = useQBittorrentAppInfo(instanceId)
  const libtorrentVersionLabel = versionInfo.libtorrentMajorVersion? `libtorrent ${versionInfo.libtorrentMajorVersion}.x`: "libtorrent 1.x"

  const { data: activeTrackers, fetchStatus: trackersFetchStatus, isError: trackersError } = useInstanceTrackers(instanceId, { enabled: open, staleTimeMs: 0 })

  const { data: capabilities } = useInstanceCapabilities(instanceId)
  const hasQBittorrentCreator = !capabilities?.webAPIVersion || capabilities.supportsTorrentCreation
  const defaultHost = hasQBittorrentCreator ? "qbittorrent" : "qui"
  const { data: sharesFiles = false } = useQuery({
    ...instancesQuery,
    select: (instances) => instances.some(({ id, hasLocalFilesystemAccess }) => id === instanceId && hasLocalFilesystemAccess),
  })
  const supportsFormatSelection = hasQBittorrentCreator && versionInfo.isLibtorrent2 !== false
  const newTracker = useCallback((tracker: Omit<TrackerDraft, "id">): TrackerDraft => ({
    ...tracker,
    id: ++trackerId.current,
  }), [])

  const mutation = useMutation({
    gcTime: 0,
    mutationFn: (data: TorrentCreationParams) => api.createTorrent(instanceId, data),
    onSuccess: () => {
      setError(null)
      onOpenChange(false)
      form.reset()
      mutation.reset()
      queryClient.invalidateQueries({ queryKey: ["torrent-creation-tasks", instanceId] })
      queryClient.invalidateQueries({ queryKey: ["active-task-count", instanceId] })
      toast.success(t("creatorDialog.toast.taskQueued"), onShowTasks ? { action: { label: t("creatorDialog.toast.viewTasks"), onClick: onShowTasks } } : undefined)
    },
    onError: (err: Error) => {
      setError(err.message)
      toast.error(err.message || t("creatorDialog.toast.taskFailed"))
      mutation.reset()
    },
  })

  const form = useForm({
    defaultValues: DEFAULT_CREATOR_VALUES,
    onSubmit: async ({ value }) => {
      setError(null)

      if (hasFilterConflict(value)) {
        setAdvancedOpen(true)
        return
      }
      if (value.trackers.some((tracker) => tracker.lookupStatus === "loading")) return
      const trackerTargets = value.trackers.map(({ announceURL, source }) => ({ announceURL: announceURL.trim(), source }))
      if (trackerTargets.some(({ announceURL }) => !announceURL)) {
        setError(t("creatorDialog.missingAnnounce"))
        return
      }
      const format = supportsFormatSelection ? value.format : "v1"

      const params: TorrentCreationParams = {
        sourcePath: value.sourcePath,
        sourceHost: sharesFiles ? (hasQBittorrentCreator ? undefined : "qui") : value.sourceHost ?? defaultHost,
        private: value.private,
        trackerTargets: trackerTargets.length ? trackerTargets : undefined,
        trackerMode: trackerTargets.length > 1 ? value.trackerMode : undefined,
        comment: value.comment || undefined,
        source: value.source || undefined,
        startSeeding: value.startSeeding,
        format,
        pieceSize: Number(value.pieceSize) || undefined,
        torrentFilePath: value.torrentFilePath || undefined,
        urlSeeds: parseCreatorLines(value.urlSeeds),
        forceNewHash: value.forceNewHash || undefined,
        includePatterns: parseCreatorLines(value.includePatterns),
        excludePatterns: parseCreatorLines(value.excludePatterns),
        entropy: value.entropy || undefined,
        name: value.name.trim() || undefined,
        noDate: value.noDate || undefined,
        noCreator: value.noCreator || undefined,
        maxPieceLength: Number(value.maxPieceLength) || undefined,
      }

      mutation.mutate(params)
    },
  })

  const sourceHost = useStore(form.store, (state) => state.values.sourceHost) ?? defaultHost
  const isDiscoveringTrackers = useStore(form.store, (state) =>
    state.values.trackers.some((tracker) => tracker.lookupStatus === "loading")
  )
  const choosesHost = !sharesFiles && (hasQBittorrentCreator || sourceHost === "qbittorrent")
  const supportsPathAutocomplete = capabilities?.supportsPathAutocomplete === true && (!choosesHost || sourceHost === "qbittorrent")
  const supportsOutputAutocomplete = supportsPathAutocomplete && !incognito.on
  const comment = useIncognitoInput(incognito, "comment", useStore(form.store, (state) => state.values.comment), open, (value) => form.setFieldValue("comment", value))
  const nameOverride = useIncognitoInput(incognito, "filePath", useStore(form.store, (state) => state.values.name), open, (value) => form.setFieldValue("name", value))
  const outputPath = useIncognitoInput(incognito, "filePath", useStore(form.store, (state) => state.values.torrentFilePath), open, (value) => form.setFieldValue("torrentFilePath", value))

  const setSourcePath = useCallback((path: string) => {
    form.setFieldValue("sourcePath", path)
  }, [form])

  const setTorrentFilePath = useCallback((path: string) => {
    form.setFieldValue("torrentFilePath", path)
  }, [form])

  const {
    suggestions: sourcePathSuggestions,
    handleInputChange: handleSourcePathInputChange,
    handleSelect: handleSourcePathSelect,
    handleKeyDown: handleSourcePathKeyDown,
    highlightedIndex: sourcePathHighlightedIndex,
    showSuggestions: showSourcePathSuggestions,
    inputRef: sourcePathInputRef,
    listRef: sourcePathListRef,
  } = usePathAutocomplete(setSourcePath, instanceId, { includeFiles: true })

  const {
    suggestions: torrentFilePathSuggestions,
    handleInputChange: handleTorrentFilePathInputChange,
    handleSelect: handleTorrentFilePathSelect,
    handleKeyDown: handleTorrentFilePathKeyDown,
    highlightedIndex: torrentFilePathHighlightedIndex,
    showSuggestions: showTorrentFilePathSuggestions,
    inputRef: torrentFilePathInputRef,
    listRef: torrentFilePathListRef,
  } = usePathAutocomplete(setTorrentFilePath, instanceId)

  useEffect(() => {
    if (!supportsFormatSelection) {
      form.setFieldValue("format", "v1")
    }
  }, [supportsFormatSelection, form])

  useEffect(() => {
    if (!open) {
      lookupSession.current += 1
      form.reset()
      setError(null)
      setAdvancedOpen(false)
    }
  }, [open, form])

  const discoverActiveTrackers = useCallback((run: number) => {
    const session = lookupSession.current
    api.getActiveTrackerURLs(instanceId).then((urlsByHost) => {
      queryClient.invalidateQueries({ queryKey: instanceTrackersQueryOptions(instanceId).queryKey })
      if (session !== lookupSession.current) return
      form.setFieldValue("trackers", (current) => current.map((row) => {
        if (row.lookupRun !== run || !row.host) return row
        const urls = matchingActiveURLs(urlsByHost, row.host)
        if (urls.length === 0) {
          return { ...row, activeURLs: undefined, lookupStatus: "empty", lookupRun: undefined }
        }
        return { ...row, announceURL: urls[0], activeURLs: urls, lookupStatus: undefined, lookupRun: undefined }
      }))
    }).catch(() => {
      if (session !== lookupSession.current) return
      form.setFieldValue("trackers", (current) => current.map((row) =>
        row.lookupRun === run ? { ...row, lookupStatus: "error", lookupRun: undefined } : row
      ))
    })
  }, [form, instanceId, queryClient])

  const handleDiscoverHost = useCallback((host: string) => {
    const run = ++lookupRun.current
    form.setFieldValue("trackers", (current) => {
      const index = current.findIndex((tracker) => tracker.host === host && !tracker.announceURL)
      if (index >= 0) {
        return current.map((tracker, i) => i === index
          ? { ...tracker, useActive: true, activeURLs: undefined, lookupStatus: "loading", lookupRun: run }
          : tracker)
      }
      return [...current, newTracker({ announceURL: "", host, useActive: true, lookupStatus: "loading", lookupRun: run })]
    })
    discoverActiveTrackers(run)
  }, [discoverActiveTrackers, form, newTracker])

  const handleRetryLookup = useCallback((id: number) => {
    const run = ++lookupRun.current
    form.setFieldValue("trackers", (current) => current.map((row) =>
      row.id === id ? { ...row, lookupStatus: "loading", lookupRun: run } : row
    ))
    discoverActiveTrackers(run)
  }, [discoverActiveTrackers, form])

  return (
    <ResponsiveDialog
      kind="form"
      size="wide"
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!mutation.isPending}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        document.getElementById("sourcePath")?.focus()
      }}
      title={t("creatorDialog.title")}
      description={t("creatorDialog.description")}
      footer={
        <DialogActions>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
          >
            {t("creatorDialog.cancel")}
          </Button>
          <Button type="submit" form={FORM_ID} pending={mutation.isPending} disabled={isDiscoveringTrackers}>
            {t("creatorDialog.createTorrent")}
          </Button>
        </DialogActions>
      }
    >
      <form
        id={FORM_ID}
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          form.handleSubmit()
        }}
        className="space-y-4"
      >
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <TorrentCreatorPresets
          activeTrackers={activeTrackers}
          getValues={() => form.state.values}
          onApply={({ settings, trackers }) => {
            const run = trackers.some((tracker) => tracker.useActive) ? ++lookupRun.current : undefined
            const rows = trackers.map((tracker) => newTracker({
              ...tracker,
              announceURL: "",
              lookupStatus: tracker.useActive ? "loading" : undefined,
              lookupRun: tracker.useActive ? run : undefined,
            }))
            if (!supportsFormatSelection && settings.format !== "v1") {
              toast.warning(t("creatorDialog.formatUnavailableTitle"))
            }
            comment.pick(settings.comment)
            nameOverride.pick(settings.name)
            outputPath.pick(settings.torrentFilePath)
            form.reset({
              ...DEFAULT_CREATOR_VALUES,
              ...settings,
              format: supportsFormatSelection ? settings.format : "v1",
              sourcePath: form.getFieldValue("sourcePath"),
              sourceHost: form.getFieldValue("sourceHost"),
              trackers: rows,
            }, { keepDefaultValues: true })
            if (run !== undefined) discoverActiveTrackers(run)
          }}
        />

        {choosesHost && (
          <form.Field name="sourceHost">
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor="sourceHost">{t("creatorDialog.sourceHost")}</Label>
                <Select value={sourceHost} onValueChange={(value) => field.handleChange(value === "qui" ? value : "qbittorrent")}>
                  <SelectTrigger id="sourceHost" aria-describedby="source-host-help"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="qbittorrent">{t("creatorDialog.sourceHostQBittorrent")}</SelectItem>
                    <SelectItem value="qui">{t("creatorDialog.sourceHostQui")}</SelectItem>
                  </SelectContent>
                </Select>
                <p id="source-host-help" className="text-sm text-muted-foreground">{t("creatorDialog.sourceHostHelp")}</p>
              </div>
            )}
          </form.Field>
        )}

        <form.Field name="sourcePath">
          {(field) => (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="sourcePath">
                  {t("creatorDialog.sourcePath")} <span className="text-destructive">*</span>
                </Label>
                <FieldHelp>
                  <p>{t("creatorDialog.sourcePathHelp")}</p>
                  <p className="mt-1">{t("creatorDialog.sourcePathTooltip")}</p>
                </FieldHelp>
              </div>
              <Input
                id="sourcePath"
                ref={supportsPathAutocomplete ? sourcePathInputRef : undefined}
                placeholder={t("creatorDialog.sourcePathPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                value={field.state.value}
                onBlur={field.handleBlur}
                onKeyDown={supportsPathAutocomplete ? handleSourcePathKeyDown : undefined}
                onChange={(e) => {
                  field.handleChange(e.target.value)
                  form.setFieldValue("sourceHost", sourceHost)
                  if (supportsPathAutocomplete) {
                    handleSourcePathInputChange(e.target.value)
                  }
                }}
                required
              />

              {supportsPathAutocomplete && showSourcePathSuggestions && (
                <PathSuggestions
                  suggestions={sourcePathSuggestions}
                  highlightedIndex={sourcePathHighlightedIndex}
                  onSelect={handleSourcePathSelect}
                  listRef={sourcePathListRef}
                />
              )}
            </div>
          )}
        </form.Field>

        <form.Field name="private">
          {(field) => (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="private">{t("creatorDialog.privateTorrent")}</Label>
                <FieldHelp>{t("creatorDialog.privateDescription")}</FieldHelp>
              </div>
              <Switch
                id="private"
                checked={field.state.value}
                onCheckedChange={field.handleChange}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="trackers">
          {(field) => (
            <>
              <TorrentCreatorTrackers
                trackers={field.state.value}
                activeTrackers={trackersError ? undefined : activeTrackers}
                trackersPending={trackersFetchStatus !== "idle"}
                newTracker={newTracker}
                onDiscoverHost={handleDiscoverHost}
                onRetryLookup={handleRetryLookup}
                onChange={field.handleChange}
              />
              {field.state.value.length > 1 && (
                <form.Field name="trackerMode">
                  {(mode) => (
                    <div className="space-y-2">
                      <Label htmlFor="trackerMode">{t("creatorDialog.trackerMode")}</Label>
                      <Select value={mode.state.value} onValueChange={(value) => mode.handleChange(value === "individual" ? value : "auto")}>
                        <SelectTrigger id="trackerMode"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">{t("creatorDialog.sharedWhenCompatible")}</SelectItem>
                          <SelectItem value="individual">{t("creatorDialog.separateTorrents")}</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-sm text-muted-foreground">{t("creatorDialog.trackerModeHelp")}</p>
                    </div>
                  )}
                </form.Field>
              )}
            </>
          )}
        </form.Field>

        <form.Field name="startSeeding">
          {(field) => (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="startSeeding">{t("creatorDialog.addToQBittorrent")}</Label>
                <FieldHelp>{t("creatorDialog.addToQBittorrentDescription")}</FieldHelp>
              </div>
              <Switch
                id="startSeeding"
                checked={field.state.value}
                onCheckedChange={field.handleChange}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="forceNewHash">
          {(field) => (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="forceNewHash">{t("creatorDialog.forceNewHash")}</Label>
                <Switch id="forceNewHash" checked={field.state.value} aria-describedby="creator-hash-help"
                  onCheckedChange={field.handleChange} />
              </div>
              <p id="creator-hash-help" className="text-sm text-muted-foreground">{t("creatorDialog.forceNewHashHelp")}</p>
            </div>
          )}
        </form.Field>

        <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center justify-between py-2 text-left text-sm font-medium"
            >
              <span>{t("creatorDialog.advancedOptions")}</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`}
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-4 pt-4">
            <form.Field name="comment">
              {() => (
                <div className="space-y-2">
                  <Label htmlFor="comment">{t("creatorDialog.comment")}</Label>
                  <Input
                    id="comment"
                    ref={(input) => comment.clearOnDelete(input)}
                    placeholder={comment.placeholder ?? t("creatorDialog.commentPlaceholder")}
                    value={comment.value}
                    onChange={(e) => comment.edit(e.target.value)}
                  />
                </div>
              )}
            </form.Field>

            <form.Field name="source">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="source">{t("creatorDialog.source")}</Label>
                  <Input
                    id="source"
                    placeholder={t("creatorDialog.sourcePlaceholder")}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                </div>
              )}
            </form.Field>

            {supportsFormatSelection ? (
              <form.Field name="format">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor="format">{t("creatorDialog.torrentFormat")}</Label>
                    <Select
                      value={field.state.value}
                      onValueChange={(value) => field.handleChange(value === "v2" || value === "hybrid" ? value : "v1")}
                    >
                      <SelectTrigger id="format">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="v1">{t("creatorDialog.formatV1")}</SelectItem>
                        <SelectItem value="v2">{t("creatorDialog.formatV2")}</SelectItem>
                        <SelectItem value="hybrid">{t("creatorDialog.formatHybrid")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-sm text-muted-foreground">
                      {t("creatorDialog.formatHelp")}
                    </p>
                  </div>
                )}
              </form.Field>
            ) : (
              <Alert>
                <Info className="h-4 w-4" />
                <AlertTitle>{t("creatorDialog.formatUnavailableTitle")}</AlertTitle>
                <AlertDescription>
                  {hasQBittorrentCreator
                    ? t("creatorDialog.formatUnavailableDescription", { version: libtorrentVersionLabel })
                    : t("creatorDialog.localOnlyHelp")}
                </AlertDescription>
              </Alert>
            )}

            <form.Field name="pieceSize">
              {(field) => (
                <div className="space-y-2">
                  <PieceSizeSelect id="pieceSize" label={t("creatorDialog.pieceSize")} defaultLabel={t("creatorDialog.pieceSizePlaceholder")}
                    value={field.state.value} onChange={field.handleChange} />
                  <p className="text-sm text-muted-foreground">{t("creatorDialog.pieceSizeHelp")}</p>
                </div>
              )}
            </form.Field>

            <form.Field name="maxPieceLength">
              {(field) => <PieceSizeSelect id="maxPieceLength" label={t("creatorDialog.maxPieceLength")} defaultLabel={t("creatorDialog.noPieceLimit")}
                value={field.state.value} onChange={field.handleChange} />}
            </form.Field>

            <form.Field name="name">
              {() => (
                <div className="space-y-2">
                  <Label htmlFor="creator-name">{t("creatorDialog.nameOverride")}</Label>
                  <Input id="creator-name" ref={(input) => nameOverride.clearOnDelete(input)} placeholder={nameOverride.placeholder} value={nameOverride.value} onChange={(event) => nameOverride.edit(event.target.value)} />
                </div>
              )}
            </form.Field>

            <div className="space-y-2">
              {([
                ["includePatterns", "creatorDialog.includePatterns"],
                ["excludePatterns", "creatorDialog.excludePatterns"],
              ] as const).map(([name, label]) => (
                <form.Field key={name} name={name}>
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={name}>{t(label)}</Label>
                      <Textarea id={name} rows={2} value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} />
                    </div>
                  )}
                </form.Field>
              ))}
              <p className="text-sm text-muted-foreground">{t("creatorDialog.globHelp")}</p>
              <form.Subscribe selector={({ values }) => hasFilterConflict(values)}>
                {(conflict) => conflict && <p className="text-sm text-destructive">{t("creatorDialog.filterConflict")}</p>}
              </form.Subscribe>
            </div>

            {([
              ["entropy", "creatorDialog.entropy"],
              ["noDate", "creatorDialog.noDate"],
              ["noCreator", "creatorDialog.noCreator"],
            ] as const).map(([name, label]) => (
              <form.Field key={name} name={name}>
                {(field) => (
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={name}>{t(label)}</Label>
                    <Switch id={name} checked={field.state.value} onCheckedChange={field.handleChange} />
                  </div>
                )}
              </form.Field>
            ))}

            <form.Field
              name="torrentFilePath"
              validators={{
                onChange: ({ value }) => {
                  const result = torrentFilePathSchema.safeParse(value)
                  return result.success ? undefined : t("creatorDialog.saveTorrentToInvalid")
                },
              }}
            >
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="torrentFilePath">{t("creatorDialog.saveTorrentTo")}</Label>
                  <Input
                    id="torrentFilePath"
                    ref={supportsOutputAutocomplete ? torrentFilePathInputRef : (input) => outputPath.clearOnDelete(input, field.handleChange)}
                    placeholder={outputPath.placeholder ?? t("creatorDialog.saveTorrentToPlaceholder")}
                    autoComplete="off"
                    spellCheck={false}
                    value={outputPath.value}
                    aria-invalid={field.state.meta.isTouched && !!field.state.meta.errors[0]}
                    onBlur={field.handleBlur}
                    onKeyDown={supportsOutputAutocomplete ? handleTorrentFilePathKeyDown : undefined}
                    onChange={(e) => {
                      outputPath.edit(e.target.value, field.handleChange)
                      if (supportsOutputAutocomplete) {
                        handleTorrentFilePathInputChange(e.target.value)
                      }
                    }}
                  />

                  {supportsOutputAutocomplete && showTorrentFilePathSuggestions && (
                    <PathSuggestions
                      suggestions={torrentFilePathSuggestions}
                      highlightedIndex={torrentFilePathHighlightedIndex}
                      onSelect={handleTorrentFilePathSelect}
                      listRef={torrentFilePathListRef}
                    />
                  )}

                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <span>{t("creatorDialog.saveTorrentToHelp")}</span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 cursor-help shrink-0" />
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs">
                        <p>{t("creatorDialog.saveTorrentToTooltip")}</p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  {field.state.meta.isTouched && field.state.meta.errors[0] && (
                    <p className="text-sm text-destructive">{field.state.meta.errors[0]}</p>
                  )}
                </div>
              )}
            </form.Field>

            <form.Field name="urlSeeds">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="urlSeeds">{t("creatorDialog.webSeeds")}</Label>
                  <Textarea
                    id="urlSeeds"
                    placeholder={t("creatorDialog.webSeedsPlaceholder")}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    rows={3}
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("creatorDialog.webSeedsHelp")}
                  </p>
                </div>
              )}
            </form.Field>
          </CollapsibleContent>
        </Collapsible>
      </form>
    </ResponsiveDialog>
  )
}
