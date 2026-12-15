/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useId, useState } from "react"
import { Eye, EyeOff, Loader2, Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingNote } from "@/components/ui/loading-note"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useIncognito, type IncognitoView } from "@/lib/incognito"
import { announceHost, parseCreatorLines, type TrackerDraft } from "./torrent-creator-fields"

function maskAnnounceURL(raw: string): string {
  try {
    const parsed = new URL(raw.trim())
    const base = parsed.host ? `${parsed.protocol}//${parsed.host}` : parsed.protocol
    return (parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash ? `${base}/••••` : base
  } catch {
    return "••••"
  }
}

function formatCandidateURL(
  url: string,
  index: number,
  allURLs: string[],
  revealed: boolean,
  incognito: IncognitoView
): string {
  if (incognito.on) return incognito.tracker(url)
  if (revealed) return url
  const masked = maskAnnounceURL(url)
  const duplicate = allURLs.some((other, otherIndex) => otherIndex !== index && maskAnnounceURL(other) === masked)
  return duplicate ? `${masked} (#${index + 1})` : masked
}

interface TorrentCreatorTrackersProps {
  trackers: TrackerDraft[]
  activeTrackers?: Record<string, string>
  trackersPending: boolean
  newTracker: (tracker: Omit<TrackerDraft, "id">) => TrackerDraft
  onDiscoverHost: (host: string) => void
  onRetryLookup: (trackerId: number) => void
  onChange: (trackers: TrackerDraft[]) => void
}

export function TorrentCreatorTrackers({
  trackers,
  activeTrackers,
  trackersPending,
  newTracker,
  onDiscoverHost,
  onRetryLookup,
  onChange,
}: TorrentCreatorTrackersProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const active = Object.entries(activeTrackers ?? {}).sort(([a], [b]) => a.localeCompare(b))

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t("creatorDialog.trackers")}</legend>
      <p className="text-sm text-muted-foreground">{t("creatorDialog.trackersSelectHelp")}</p>
      <div className="flex flex-wrap gap-2">
        {(trackersPending || active.length > 0) && (
          <Select value="" disabled={trackersPending} onValueChange={(host) => {
            const announceURL = activeTrackers?.[host]
            if (announceURL === undefined) return
            if (!announceURL) {
              onDiscoverHost(host)
              return
            }
            const site = announceHost(announceURL) || host
            const index = trackers.findIndex((tracker) => tracker.host === site && !tracker.announceURL)
            if (index >= 0) {
              onChange(trackers.map((tracker, i) => i === index
                ? { ...tracker, announceURL, useActive: true, activeURLs: undefined, lookupStatus: undefined, lookupRun: undefined }
                : tracker))
            } else if (!trackers.some((tracker) => tracker.announceURL === announceURL)) {
              onChange([...trackers, newTracker({ announceURL, host: site, useActive: true })])
            }
          }}>
            <SelectTrigger aria-label={t("creatorDialog.trackersSelectPlaceholder")}>
              <SelectValue placeholder={t("creatorDialog.trackersSelectPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {active.map(([host]) => <SelectItem key={host} value={host}>{incognito.tracker(host)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Button type="button" variant="outline" onClick={() => onChange([...trackers, newTracker({ announceURL: "" })])}>
          <Plus />
          {t("creatorDialog.addTracker")}
        </Button>
      </div>
      {trackers.map((tracker, index) => (
        <TrackerRow
          key={tracker.id}
          tracker={tracker}
          number={index + 1}
          incognito={incognito}
          onChange={(value) => onChange(trackers.map((item) => item.id === tracker.id ? value : item))}
          onRetryLookup={() => onRetryLookup(tracker.id)}
          onPasteList={(urls) => onChange([
            ...trackers.slice(0, index),
            { ...tracker, announceURL: urls[0], host: undefined, useActive: undefined, activeURLs: undefined, lookupStatus: undefined, lookupRun: undefined },
            ...urls.slice(1).map((announceURL) => newTracker({ announceURL })),
            ...trackers.slice(index + 1),
          ])}
          onRemove={() => onChange(trackers.filter((item) => item.id !== tracker.id))}
        />
      ))}
    </fieldset>
  )
}

interface TrackerRowProps {
  tracker: TrackerDraft
  number: number
  incognito: IncognitoView
  onChange: (tracker: TrackerDraft) => void
  onRetryLookup: () => void
  onPasteList: (urls: string[]) => void
  onRemove: () => void
}

function TrackerRow({ tracker, number, incognito, onChange, onRetryLookup, onPasteList, onRemove }: TrackerRowProps) {
  const { t } = useTranslation("torrents")
  const id = useId()
  const [revealed, setRevealed] = useState(false)
  const site = announceHost(tracker.announceURL) || tracker.host
  const maskRevealed = incognito.on && revealed
  const candidates = tracker.activeURLs ?? []

  return (
    <div className="space-y-2 rounded-md border p-3">
      <Label htmlFor={id}>{t("creatorDialog.announceURL", { number })}{site && ` · ${incognito.tracker(site)}`}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type={revealed ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          required
          readOnly={maskRevealed}
          value={maskRevealed ? incognito.tracker(tracker.announceURL) : tracker.announceURL}
          onChange={(event) => {
            const nextURL = event.target.value
            const nextHost = announceHost(nextURL)
            const keepCandidates = !nextHost || !tracker.host || nextHost.toLowerCase() === tracker.host.toLowerCase()
            onChange({
              ...tracker,
              announceURL: nextURL,
              activeURLs: keepCandidates ? tracker.activeURLs : undefined,
              useActive: keepCandidates ? tracker.useActive : undefined,
              lookupStatus: undefined,
              lookupRun: undefined,
            })
          }}
          onPaste={(event) => {
            if (maskRevealed) return
            const urls = parseCreatorLines(event.clipboardData.getData("text"))
            if (urls.length < 2) return
            event.preventDefault()
            onPasteList(urls)
          }}
        />
        <Button type="button" size="icon" variant="outline" onClick={() => setRevealed(!revealed)}
          aria-label={revealed ? t("creatorDialog.hideAnnounce", { number }) : t("creatorDialog.showAnnounce", { number })}>
          {revealed ? <EyeOff /> : <Eye />}
        </Button>
        <Button type="button" size="icon" variant="outline" onClick={onRemove} aria-label={t("creatorDialog.removeTracker", { number })}>
          <Trash2 />
        </Button>
      </div>
      {tracker.lookupStatus === "loading" && (
        <LoadingNote role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>{t("creatorDialog.loadingTrackerUrls")}</span>
        </LoadingNote>
      )}
      {tracker.lookupStatus === "error" && (
        <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
          <span>{t("creatorDialog.trackerLookupFailed")}</span>
          {tracker.host && (
            <Button type="button" variant="link" size="xs" onClick={onRetryLookup}>
              {t("creatorDialog.retryTrackerLookup")}
            </Button>
          )}
        </div>
      )}
      {tracker.lookupStatus === "empty" && (
        <p className="text-xs text-muted-foreground">{t("creatorDialog.noActiveTrackerUrls")}</p>
      )}
      {candidates.length > 1 && (
        <div className="space-y-1">
          <Select
            value={candidates.includes(tracker.announceURL) ? tracker.announceURL : ""}
            onValueChange={(url) => onChange({ ...tracker, announceURL: url, lookupStatus: undefined, lookupRun: undefined })}
          >
            <SelectTrigger className="font-mono text-xs" aria-label={t("creatorDialog.selectActiveAnnounce", { number })}>
              <SelectValue placeholder={t("creatorDialog.selectActiveAnnouncePlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((url, idx) => (
                <SelectItem key={url} value={url} className="font-mono text-xs">
                  {formatCandidateURL(url, idx, candidates, revealed, incognito)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {revealed || incognito.on
              ? t("creatorDialog.multipleActiveUrlsHelp")
              : t("creatorDialog.multipleActiveUrlsMaskedHelp")}
          </p>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Checkbox id={`${id}-override`} checked={tracker.source !== undefined}
          onCheckedChange={(checked) => onChange({ ...tracker, source: checked === true ? "" : undefined })} />
        <Label htmlFor={`${id}-override`}>{t("creatorDialog.overrideSource", { number })}</Label>
      </div>
      {tracker.source !== undefined && (
        <Input value={tracker.source} aria-label={t("creatorDialog.siteSource", { number })}
          placeholder={t("creatorDialog.emptySource")} onChange={(event) => onChange({ ...tracker, source: event.target.value })} />
      )}
    </div>
  )
}
