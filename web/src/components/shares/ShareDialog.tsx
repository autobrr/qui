/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { shareSettingsQueryOptions } from "@/components/shares/share-settings-query"
import { ShareOptionFields } from "@/components/shares/ShareOptionFields"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { APIError } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import {
  sharesQueryKey,
  shareTorrentUrl,
  startShares,
  type Share,
  type ShareSettings,
  type StartSharesResponse
} from "@/lib/shares-api"
import { copyTextToClipboard, formatBytes } from "@/lib/utils"
import type { TFunction } from "i18next"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Copy, Download, TriangleAlert } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export interface ShareDialogTorrent {
  hash: string
  name: string
}

interface ShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  torrents: ShareDialogTorrent[]
}

interface ShareDraft {
  days?: string
  endAtFirstDownload?: boolean
  firstDownloaderOnly?: boolean
}

export function ShareDialog({ open, onOpenChange, instanceId, torrents }: ShareDialogProps) {
  const { t } = useTranslation("shares")
  const incognito = useIncognito()
  const queryClient = useQueryClient()
  const settingsQuery = useQuery({ ...shareSettingsQueryOptions, enabled: open })
  const [formState, setFormState] = useState<{ open: boolean; id: number; draft: ShareDraft }>({ open, id: 0, draft: {} })
  const [outcome, setOutcome] = useState<{ sessionId: number; response?: StartSharesResponse; error?: Error } | null>(null)
  if (open !== formState.open) {
    setFormState({
      open,
      id: open ? formState.id + 1 : formState.id,
      draft: open ? {} : formState.draft,
    })
  }

  const settings = settingsQuery.data
  const days = formState.draft.days ?? (settings ? String(settings.defaults.days) : "")
  const endAtFirstDownload = formState.draft.endAtFirstDownload ?? settings?.defaults.endAtFirstDownload ?? false
  const firstDownloaderOnly = formState.draft.firstDownloaderOnly ?? settings?.defaults.firstDownloaderOnly ?? false
  const outside = settings?.trackerInUse === "outside"
  const validDays = daysOf(days)
  const activeSessionId = formState.id

  const mutation = useMutation({
    mutationFn: (shareDays: number) => startShares({
      instanceId,
      hashes: torrents.map((torrent) => torrent.hash),
      days: shareDays,
      endAtFirstDownload,
      firstDownloaderOnly: firstDownloaderOnly && !outside,
    }),
    onSuccess: (data) => setOutcome({ sessionId: activeSessionId, response: data }),
    onError: (error: Error) => setOutcome({ sessionId: activeSessionId, error }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sharesQueryKey }),
  })

  const currentOutcome = outcome?.sessionId === activeSessionId ? outcome : null
  const result = currentOutcome?.response
  const error = currentOutcome?.error
  const refused = error instanceof APIError ? (error.data as Partial<StartSharesResponse> | undefined)?.refused : undefined
  const close = () => onOpenChange(false)

  let footer: ReturnType<typeof DialogActions> | undefined
  if (settings) {
    footer = result ? (
      <DialogActions>
        <Button onClick={close}>{t("dialog.done")}</Button>
      </DialogActions>
    ) : (
      <DialogActions>
        <Button variant="outline" disabled={mutation.isPending} onClick={close}>{t("dialog.cancel")}</Button>
        <Button
          onClick={() => validDays !== null && mutation.mutate(validDays)}
          disabled={settings.trackerInUse === "" || validDays === null}
          pending={mutation.isPending}
        >
          {t("dialog.create", { count: torrents.length })}
        </Button>
      </DialogActions>
    )
  }

  return (
    <ResponsiveDialog
      kind="form"
      size="default"
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!mutation.isPending}
      title={<span className="flex items-center gap-2">{t("dialog.title")}<BetaBadge /></span>}
      description={t("dialog.description", { count: torrents.length, name: torrents[0] ? incognito.torrentName(torrents[0]) : "" })}
      footer={footer}
    >
      {settingsQuery.isPending && <ShareFlowPlaceholder />}
      {settingsQuery.isError && <p className="text-sm text-destructive">{t("settings.loadFailed")}</p>}
      {settings && (result ? (
        <ShareResult response={result} torrents={torrents} />
      ) : (
        <div className="space-y-5">
          <TrackerInUse settings={settings} onClose={close} />
          <ShareOptionFields
            days={days}
            daysError={validDays === null ? t("options.daysInvalid") : undefined}
            endAtFirstDownload={endAtFirstDownload}
            firstDownloaderOnly={firstDownloaderOnly}
            lockUnavailable={outside}
            disabled={mutation.isPending}
            onChange={(change) => setFormState(prev => ({ ...prev, draft: { ...prev.draft, ...change } }))}
          />
          <Alert role="note">
            <TriangleAlert className="h-4 w-4" />
            <AlertDescription>{t("dialog.warning")}</AlertDescription>
          </Alert>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>
                {incognito.reason(error.message)}
                {Array.isArray(refused) && refused.length > 1 && <RefusedList refused={refused} torrents={torrents} />}
              </AlertDescription>
            </Alert>
          )}
        </div>
      ))}
    </ResponsiveDialog>
  )
}

function ShareFlowPlaceholder() {
  return (
    <div aria-busy="true" className="space-y-5">
      <div className="space-y-1.5">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3.5 w-56" />
      </div>
      <div className="space-y-4">
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-9 w-full sm:w-32" />
        </div>
        <div className="flex items-center justify-between gap-4">
          <Skeleton className="h-3.5 w-44" />
          <Skeleton className="h-5 w-9 rounded-full" />
        </div>
        <div className="flex items-center justify-between gap-4">
          <Skeleton className="h-3.5 w-52" />
          <Skeleton className="h-5 w-9 rounded-full" />
        </div>
      </div>
    </div>
  )
}

function daysOf(text: string): number | null {
  const days = Number(text.trim())
  return Number.isInteger(days) && days >= 1 ? days : null
}

function TrackerInUse({ settings, onClose }: { settings: ShareSettings; onClose: () => void }) {
  const { t } = useTranslation("shares")
  const incognito = useIncognito()
  let text: string
  switch (settings.trackerInUse) {
    case "own":
      text = t("dialog.tracker.own", { address: incognito.tracker(settings.publicAddress) })
      break
    case "outside":
      text = t("dialog.tracker.outside", { url: incognito.tracker(settings.trackerUrl) })
      break
    default:
      text = t("settings.inUse.none")
  }
  return (
    <div className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{t("dialog.tracker.label")}</p>
        <Link to="/settings" search={{ tab: "shares" }} onClick={onClose} className="text-sm text-primary underline-offset-4 hover:underline">
          {t("dialog.tracker.settings")}
        </Link>
      </div>
      <p className={settings.trackerInUse === "" ? "text-sm text-destructive" : "text-sm text-muted-foreground break-all"}>{text}</p>
    </div>
  )
}

function RefusedList({ refused, torrents }: { refused: StartSharesResponse["refused"]; torrents: ShareDialogTorrent[] }) {
  const { t } = useTranslation("shares")
  const incognito = useIncognito()
  const nameOf = (hash: string) => incognito.torrentName(torrents.find((torrent) => torrent.hash === hash) ?? { hash, name: hash })
  return (
    <ul aria-label={t("dialog.refused")} className="mt-2 list-disc space-y-1 pl-5">
      {refused.map((entry) => (
        <li key={entry.hash} className="break-words">
          {t("dialog.refusedEntry", { name: nameOf(entry.hash), reason: incognito.reason(entry.reason) })}
        </li>
      ))}
    </ul>
  )
}

function ShareResult({ response, torrents }: { response: StartSharesResponse; torrents: ShareDialogTorrent[] }) {
  const { t } = useTranslation("shares")
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("dialog.result.description", { count: response.shares.length })}</p>
      <ul className="space-y-3">
        {response.shares.map((share) => <ShareResultRow key={share.id} share={share} />)}
      </ul>
      {response.refused.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t("dialog.refused")}</p>
          <RefusedList refused={response.refused} torrents={torrents} />
        </div>
      )}
    </div>
  )
}

function ShareResultRow({ share }: { share: Share }) {
  const { t } = useTranslation("shares")
  const { formatDate } = useDateTimeFormatters()
  const incognito = useIncognito()

  const copyMessage = async () => {
    try {
      await copyTextToClipboard(shareMessage(share, t, formatDate))
    } catch {
      toast.error(t("dialog.result.copyFailed"))
      return
    }
    toast.success(t("dialog.result.copied"))
  }

  return (
    <li className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium break-all">{incognito.torrentName(share)}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <a href={shareTorrentUrl(share.id)} download>
            <Download className="mr-1.5 h-4 w-4" />
            {t("dialog.result.torrent")}
          </a>
        </Button>
        <Button variant="outline" size="sm" onClick={copyMessage}>
          <Copy className="mr-1.5 h-4 w-4" />
          {t("dialog.result.copyMessage")}
        </Button>
      </div>
    </li>
  )
}

function shareMessage(share: Share, t: TFunction<"shares">, formatDate: (date: Date) => string): string {
  const parts = [t("message.intro", { name: share.name, size: formatBytes(share.size), date: formatDate(new Date(share.expiresAt)) })]
  if (share.endAtFirstDownload) {
    parts.push(t("message.endAtFirstDownload"))
  }
  return parts.join(" ")
}
