/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { countRoutedTorrents, RouteFailure, RouteProtectionConfirmDialog } from "@/components/cross-seed/RouteProtectionConfirm"
import { sameCrossSeedRoute } from "@/components/cross-seed/routeProtection"
import { FieldHelp } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingNote } from "@/components/ui/loading-note"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { TruncatedText } from "@/components/ui/truncated-text"
import { UnsavedMark } from "@/components/cross-seed/UnsavedMark"
import { crossSeedRouteKey, crossSeedRoutesKey, useCrossSeedRoute, useCrossSeedRoutes } from "@/hooks/useCrossSeedRoutes"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useInstances } from "@/hooks/useInstances"
import { usePathAutocomplete } from "@/hooks/usePathAutocomplete"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import { useIncognitoInput } from "@/lib/incognito/useIncognitoInput"
import { endsWithSeparator, lastSeparatorIndex, pathSeparator } from "@/lib/paths"
import { cn } from "@/lib/utils"
import type { CrossSeedRouteRow, CrossSeedRouteStatus, CrossSeedRouteTestRowResult, Instance } from "@/types"
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, Loader2 } from "lucide-react"
import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

const testResultKeys: Record<CrossSeedRouteTestRowResult, string> = {
  sees: "crossseed:routeForm.testResult.sees",
  seesFolderNotMarker: "crossseed:routeForm.testResult.seesFolderNotMarker",
  cannotSeeFolder: "crossseed:routeForm.testResult.cannotSeeFolder",
  cannotWrite: "crossseed:routeForm.testResult.cannotWrite",
}

function crossSeedKey(path: string): string {
  const slashed = path.replace(/\\/g, "/")
  const root = slashed.startsWith("//") ? "//" : slashed.startsWith("/") ? "/" : ""
  const drive = /^[a-zA-Z]:/.test(slashed)
  const parts: string[] = []
  for (const part of slashed.split("/")) {
    if (part === "..") {
      if (parts.length > (root === "//" ? 2 : drive ? 1 : 0)) parts.pop()
    } else if (part !== "." && part !== "") {
      parts.push(part)
    }
  }
  const key = root + parts.join("/")
  return drive ? key.toLowerCase() : key
}

function splitBaseDirs(configured: string): string[] {
  const dirs = new Map<string, string>()
  for (const dir of configured.split(",").map(dir => dir.trim()).filter(Boolean)) {
    if (!dirs.has(crossSeedKey(dir))) dirs.set(crossSeedKey(dir), dir)
  }
  return [...dirs.values()]
}

function nested(parent: string, child: string): boolean {
  return parent === child || child.startsWith(parent.replace(/\/$/, "") + "/")
}

function overlappingRows(rows: CrossSeedRouteRow[]): [string, string] | undefined {
  const keys = rows.map(row => crossSeedKey(row.mappedPath || row.baseDir))
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      if (nested(keys[i], keys[j]) || nested(keys[j], keys[i])) return [rows[i].baseDir, rows[j].baseDir]
    }
  }
}

export interface RouteDraft {
  crossSeedInstanceId?: number
  paths: Record<string, string>
}

interface CrossSeedRouteFormProps {
  instance: Instance
  localWrite: boolean
  draft: RouteDraft | null
  onDraftChange: (draft: RouteDraft | null) => void
}

export function CrossSeedRouteForm({ instance, localWrite, draft, onDraftChange }: CrossSeedRouteFormProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const queryClient = useQueryClient()
  const { instances = [] } = useInstances()
  const { data: routes = [], isSuccess: routesRead } = useCrossSeedRoutes()
  const saved = routes.find(route => route.sourceInstanceId === instance.id)
  const routeQuery = useCrossSeedRoute(instance, saved !== undefined)
  const savedRoute = saved ? routeQuery.data : undefined
  const { isLoading: isLoadingRoute, isFetching: isFetchingRoute } = routeQuery
  const routeReadFailed = saved !== undefined && routeQuery.isError
  const [checking, setChecking] = useState(false)
  const [confirm, setConfirm] = useState<
    | { clear: true; baseDirs?: never; countUnknown?: boolean; crossSeedInstanceId?: number; route?: CrossSeedRouteStatus }
    | { clear: false; baseDirs?: string[]; countUnknown?: never; expected: CrossSeedRouteStatus | null; target: { crossSeedInstanceId: number; rows: CrossSeedRouteRow[] } }
    | null
  >(null)

  const sourceNames = routes
    .filter(route => route.crossSeedInstanceId === instance.id)
    .flatMap(route => instances.find(other => other.id === route.sourceInstanceId)?.name ?? [])
  let disabledReason: string | undefined
  if (sourceNames.length > 0) {
    disabledReason = t("routeForm.receivesCrossSeeds", { names: sourceNames.join(", ") })
  } else if (!localWrite) {
    disabledReason = instance.filesystemMode === "remote"
      ? t("automations:queryBuilder.capabilityReasons.remoteInstance")
      : t("automations:queryBuilder.capabilityReasons.localFilesystemAccess")
  } else if (!instance.useHardlinks && !instance.useReflinks) {
    disabledReason = t("routeForm.needsLinkMode")
  }

  const candidates = instances.filter(other =>
    other.id !== instance.id &&
    other.isActive &&
    other.filesystemMode !== "remote" &&
    !routes.some(route => route.sourceInstanceId === other.id)
  )
  const capabilities = useQueries({
    queries: candidates.map(candidate => ({
      queryKey: ["instance-capabilities", candidate.id],
      queryFn: () => api.getInstanceCapabilities(candidate.id),
      enabled: disabledReason === undefined,
      staleTime: 60_000,
    })),
  })
  const options = candidates.filter((_, i) => capabilities[i].data?.supportsPathAutocomplete)
  const savedCrossSeed = instances.find(other => other.id === saved?.crossSeedInstanceId)
  if (savedCrossSeed && !options.includes(savedCrossSeed)) options.unshift(savedCrossSeed)

  const crossSeedInstanceId = draft?.crossSeedInstanceId ?? saved?.crossSeedInstanceId
  const baseRows: CrossSeedRouteRow[] = savedRoute?.rows ?? splitBaseDirs(instance.hardlinkBaseDir).map(baseDir => ({ baseDir, mappedPath: "" }))
  const formRows = baseRows.map(row => ({ baseDir: row.baseDir, mappedPath: draft?.paths[row.baseDir] ?? row.mappedPath }))
  const rows = formRows.map(row => ({ ...row, mappedPath: row.mappedPath.trim() }))
  const overlap = overlappingRows(rows)

  const testRoute = useMutation({
    mutationFn: () => api.testCrossSeedRoute(instance.id, { crossSeedInstanceId: crossSeedInstanceId!, rows }),
    onError: (error) => toast.error(t("routeForm.testFailed"), { description: <RouteFailure error={error} /> }),
  })
  const onRouteChanged = async () => {
    await queryClient.invalidateQueries({ queryKey: crossSeedRoutesKey })
    onDraftChange(null)
    testRoute.reset()
  }
  const onSaved = () => {
    toast.success(t("routeForm.saved"), { description: instance.name })
    return onRouteChanged()
  }
  const onCleared = () => {
    toast.success(t("routeForm.cleared"), { description: instance.name })
    return onRouteChanged()
  }
  const saveRoute = useMutation({
    mutationFn: (payload: { crossSeedInstanceId: number; rows: CrossSeedRouteRow[] }) =>
      api.saveCrossSeedRoute(instance.id, payload),
    onSuccess: onSaved,
    onError: (error) => toast.error(t("routeForm.saveFailed"), { description: <RouteFailure error={error} /> }),
  })
  const clearRoute = useMutation({
    mutationFn: () => api.clearCrossSeedRoute(instance.id),
    onSuccess: onCleared,
    onError: (error) => toast.error(t("routeForm.clearFailed"), { description: <RouteFailure error={error} /> }),
  })
  const readRouteFirst = (unchanged: (current: CrossSeedRouteStatus | null) => boolean, next: (current: CrossSeedRouteStatus | null) => void, readFailed: (error: Error) => void) => {
    setChecking(true)
    void api.getCrossSeedRoute(instance.id)
      .then(current => {
        if (unchanged(current)) {
          queryClient.setQueryData(crossSeedRouteKey(instance), current)
          return next(current)
        }
        toast.error(t("routeConfirm.routeChanged", { source: instance.name }))
        return onRouteChanged()
      })
      .catch(readFailed)
      .finally(() => setChecking(false))
  }
  const handleSave = () => readRouteFirst(
    current => sameCrossSeedRoute(current, savedRoute ?? null),
    decideSave,
    error => toast.error(t("routeConfirm.routeReadFailed", { source: instance.name }), { description: <RouteFailure error={error} /> })
  )
  const decideSave = (current: CrossSeedRouteStatus | null) => {
    if (crossSeedInstanceId === undefined) return
    const target = { crossSeedInstanceId, rows }
    if (!saved) return saveRoute.mutate(target)
    if (crossSeedInstanceId !== saved.crossSeedInstanceId || !savedRoute) return setConfirm({ clear: false, expected: current, target })
    const changed = savedRoute.rows
      .filter((row, i) => rows[i].mappedPath !== row.mappedPath)
      .map(row => row.baseDir)
    if (changed.length === 0) return saveRoute.mutate(target)
    setConfirm({ clear: false, baseDirs: changed, expected: current, target })
  }
  const handleClear = () => readRouteFirst(
    current => current !== null && current.crossSeedInstanceId === saved?.crossSeedInstanceId,
    current => setConfirm({ clear: true, crossSeedInstanceId: current?.crossSeedInstanceId, route: current ?? undefined }),
    () => setConfirm({ clear: true, crossSeedInstanceId: saved?.crossSeedInstanceId, countUnknown: true })
  )
  const confirmRows = savedRoute === null ? [] : savedRoute?.rows.filter(row => !confirm?.baseDirs || confirm.baseDirs.includes(row.baseDir))

  const edit = (next: { crossSeedInstanceId?: number; baseDir?: string; mappedPath?: string }) => {
    testRoute.reset()
    onDraftChange({
      crossSeedInstanceId: next.crossSeedInstanceId ?? draft?.crossSeedInstanceId,
      paths: next.baseDir === undefined ? draft?.paths ?? {} : { ...draft?.paths, [next.baseDir]: next.mappedPath ?? "" },
    })
  }

  const busy = checking || testRoute.isPending || saveRoute.isPending || clearRoute.isPending
  const routeRead = routesRead && !isFetchingRoute && !routeReadFailed && (saved === undefined || savedRoute !== undefined)
  const canSubmit = disabledReason === undefined && crossSeedInstanceId !== undefined && rows.length > 0 && overlap === undefined && routeRead && !busy
  const testResult = testRoute.data
  const picker = (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={`route-picker-${instance.id}`}>{t("routeForm.crossSeedInstance")}</Label>
        <FieldHelp>{t("routeForm.crossSeedInstanceDescription")}</FieldHelp>
      </div>
      {disabledReason && <p className="text-xs text-muted-foreground">{disabledReason}</p>}
      <Select
        value={crossSeedInstanceId === undefined ? "" : String(crossSeedInstanceId)}
        onValueChange={(value) => edit({ crossSeedInstanceId: Number(value) })}
        disabled={disabledReason !== undefined || busy}
      >
        <SelectTrigger id={`route-picker-${instance.id}`}>
          <SelectValue placeholder={t("routeForm.noCrossSeedInstance")} />
        </SelectTrigger>
        <SelectContent>
          {options.map(option => (
            <SelectItem key={option.id} value={String(option.id)}>{option.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )

  if (disabledReason && !saved) {
    return (
      <div className="space-y-4">
        <Separator />
        {picker}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Separator />
      {picker}

      {savedRoute?.brokenRule && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{t("routeForm.brokenRule", { reason: incognito.reason(savedRoute.brokenRule) })}</AlertDescription>
        </Alert>
      )}

      {crossSeedInstanceId !== undefined && (isLoadingRoute ? (
        <LoadingNote className="flex"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-muted-foreground" /></LoadingNote>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5">
            <Label>{t("routeForm.mappedPaths")}</Label>
            <FieldHelp>{t("routeForm.mappedPathsDescription")}</FieldHelp>
          </div>
          {formRows.map(row => (
            <RoutePathInput
              key={row.baseDir}
              baseDir={row.baseDir}
              crossSeedInstanceId={crossSeedInstanceId}
              draft={draft?.paths[row.baseDir] !== undefined}
              value={row.mappedPath}
              onChange={(mappedPath) => edit({ baseDir: row.baseDir, mappedPath })}
              disabled={disabledReason !== undefined || busy}
            />
          ))}
          {overlap && (
            <p className="text-xs text-destructive">{t("routeForm.overlap", { first: incognito.savePath(overlap[0]), second: incognito.savePath(overlap[1]) })}</p>
          )}

          {testResult?.crossSeedUnavailable ? (
            <div className="text-sm text-destructive">
              <p>{t("routeStatus.unavailable")}</p>
              <p className="text-xs text-muted-foreground">{incognito.reason(testResult.crossSeedUnavailable.replace(/^Cross-seed instance unavailable: /, ""))}</p>
            </div>
          ) : testResult && (
            <ul className="space-y-1 text-sm">
              {testResult.rows.map(result => (
                <li key={result.baseDir} className={result.result === "sees" ? "text-primary" : "text-destructive"}>
                  {t("routeForm.testResultRow", { baseDir: incognito.savePath(result.baseDir), listedPath: incognito.savePath(result.listedPath), result: t(testResultKeys[result.result]) })}
                  {result.result === "seesFolderNotMarker" && (
                    <span className="block text-xs text-muted-foreground">{t("routeForm.markerHint")}</span>
                  )}
                  {result.error && <span className="block text-xs text-muted-foreground">{incognito.reason(result.error)}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => testRoute.mutate()} pending={testRoute.isPending} disabled={!canSubmit}>
          {t("routeForm.testRoute")}
        </Button>
        <Button size="sm" onClick={handleSave} pending={saveRoute.isPending} disabled={!canSubmit}>
          {t("routeForm.saveRoute")}
        </Button>
        {saved && (
          <Button size="sm" variant="destructive" onClick={handleClear} pending={clearRoute.isPending} disabled={busy || isFetchingRoute}>
            {t("routeForm.clearRoute")}
          </Button>
        )}
        {draft !== null && <UnsavedMark />}
      </div>
      {disabledReason === undefined && crossSeedInstanceId === undefined && (
        <p className="text-xs text-muted-foreground">{t("routeForm.pickCrossSeedInstance")}</p>
      )}

      <RouteProtectionConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => { if (!open) setConfirm(null) }}
        onConfirm={() => confirm?.clear ? clearRoute.mutateAsync() : confirm ? saveRoute.mutateAsync(confirm.target) : undefined}
        retryCheck={confirm ? {
          sourceId: instance.id,
          isUnchanged: current => confirm.clear
            ? current !== null && (confirm.route ? sameCrossSeedRoute(current, confirm.route) : current.crossSeedInstanceId === confirm.crossSeedInstanceId)
            : sameCrossSeedRoute(current, confirm.expected),
          isApplied: current => confirm.clear
            ? current === null
            : sameCrossSeedRoute(current, confirm.target),
          onUnchanged: current => queryClient.setQueryData(crossSeedRouteKey(instance), current),
          onApplied: confirm.clear ? onCleared : onSaved,
          onChanged: onRouteChanged,
        } : undefined}
        sourceName={instance.name}
        crossSeedName={savedCrossSeed?.name ?? ""}
        routedTorrents={routeReadFailed || confirm?.countUnknown ? null : confirmRows && countRoutedTorrents(confirmRows)}
        clear={confirm?.clear}
        confirmLabel={t(confirm?.clear ? "routeForm.clearRoute" : "routeForm.saveRoute")}
      />
    </div>
  )
}

function RoutePathInput({ baseDir, crossSeedInstanceId, draft, value, onChange, disabled }: {
  baseDir: string
  crossSeedInstanceId: number
  draft: boolean
  value: string
  onChange: (value: string) => void
  disabled: boolean
}) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const path = useIncognitoInput(incognito, "savePath", value, draft, onChange)
  const [waitingForSeparator, setWaitingForSeparator] = useState(false)
  const id = useId()
  const { data: capabilities } = useInstanceCapabilities(crossSeedInstanceId)
  const suggestsFolders = capabilities?.supportsPathAutocomplete ?? false
  const { suggestions, handleInputChange, handleSelect, handleKeyDown, handleBlur, highlightedIndex, showSuggestions, inputRef, listRef } =
    usePathAutocomplete(path.pick, crossSeedInstanceId)
  const suggestionLabel = (entry: string) => incognito.savePath(incognito.on && !endsWithSeparator(entry) ? entry + pathSeparator(entry) : entry)

  const change = (next: string) => {
    const wait = incognito.on && (path.hidden || waitingForSeparator) && lastSeparatorIndex(next) < 0
    setWaitingForSeparator(wait)
    path.edit(next)
    if (suggestsFolders) handleInputChange(wait ? "" : next)
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id} size="sm" className="text-muted-foreground">{incognito.savePath(baseDir)}</Label>
      <Input
        ref={input => {
          inputRef.current = input
          path.clearOnDelete(input, change)
        }}
        id={id}
        autoComplete="off"
        spellCheck={false}
        value={path.value}
        disabled={disabled}
        placeholder={path.placeholder ?? t("routeForm.samePathPlaceholder")}
        onChange={event => change(event.target.value)}
        onKeyDown={waitingForSeparator ? undefined : handleKeyDown}
        onBlur={handleBlur}
      />
      {suggestsFolders && !waitingForSeparator && showSuggestions && (
        <div className="relative">
          <div ref={listRef} className="absolute left-0 right-0 z-50 mt-1 rounded-md border bg-popover text-popover-foreground shadow-md">
            <div className="max-h-55 overflow-y-auto py-1">
              {suggestions.map((entry, index) => (
                <button
                  key={entry}
                  type="button"
                  className={cn("w-full px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground", highlightedIndex === index && "bg-accent text-accent-foreground")}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelect(entry)}
                >
                  <TruncatedText className="block text-left" openOnTap={false}>{suggestionLabel(entry)}</TruncatedText>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
