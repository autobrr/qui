/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert, X } from "lucide-react"
import { useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { useSonner, type ToastT } from "sonner"

import { openProblemReport } from "@/components/problem-reports/open"
import { badgeVariants } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { BELOW_LG_QUERY, useMediaQuery } from "@/hooks/useMediaQuery"
import { useNow } from "@/hooks/useNow"
import { useProblemReportsAvailable } from "@/hooks/useProblemReportsAvailable"
import { useToastCenter } from "@/hooks/useToastCenter"
import { toastErrorText } from "@/lib/browser-errors"
import { formatNarrowAge } from "@/lib/dateTimeUtils"
import { useIncognitoMode } from "@/lib/incognito"
import {
  clearRecentToasts,
  closeRecentToasts,
  closeToast,
  finishToast,
  formIsOpen,
  isToastAction,
  openRecentToasts,
  phaseOf,
  readToastCenter,
  subscribeForms,
  subscribeToastCenter,
  toastElapsed,
  toastLife,
  toastText,
  unreadFailures,
  type RecentToast,
  type ToastPhase
} from "@/lib/toast-center"
import { cn } from "@/lib/utils"

const HOLD_GRACE_MS = 900
const SWIPE_START_PX = 6
const SWIPE_AWAY_PX = 72

function subscribeVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener)
  return () => document.removeEventListener("visibilitychange", listener)
}

function readHidden() {
  return document.hidden
}

const TONE: Record<string, string> = {
  success: "text-success",
  error: "text-destructive",
  warning: "text-warning",
  info: "text-info",
}

function StatusIcon({ type }: { type: ToastT["type"] }) {
  if (type === "success") return <CircleCheck />
  if (type === "error") return <CircleX />
  if (type === "warning") return <TriangleAlert />
  if (type === "loading") return <LoaderCircle className="animate-spin motion-reduce:[animation-duration:6s]" />
  return <Info />
}

function Hairline({ id, life, held }: { id: ToastT["id"]; life: number; held: boolean }) {
  const [elapsed] = useState(() => toastElapsed(id))
  return (
    <span
      aria-hidden
      style={{ animationDuration: `${life}ms`, animationDelay: `-${elapsed}ms`, animationPlayState: held ? "paused" : "running" }}
      className="absolute inset-x-0 bottom-0 h-px origin-left animate-[toast-drain_linear_forwards] bg-foreground/12 motion-reduce:hidden"
    />
  )
}

interface NoticeProps {
  toast: ToastT
  phase: ToastPhase
  lead: boolean
  held: boolean
  more: number
  opensRecent: boolean
  onRelease: () => void
}

function Notice({ toast, phase, lead, held, more, opensRecent, onRelease }: NoticeProps) {
  const { t } = useTranslation("common")
  const drag = useRef<{ x: number; moved: boolean } | null>(null)
  const swiped = useRef(false)
  const [dx, setDx] = useState(0)
  const life = toastLife(toast)

  const close = (exit: "fade" | "swipe") => {
    closeToast(toast.id, exit)
    onRelease()
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") return
    drag.current = { x: event.clientX, moved: false }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start) return
    const distance = Math.max(0, event.clientX - start.x)
    if (distance > SWIPE_START_PX && !start.moved) {
      start.moved = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (start.moved) setDx(distance)
  }
  const onPointerEnd = () => {
    const start = drag.current
    drag.current = null
    if (!start?.moved) return
    swiped.current = true
    window.setTimeout(() => {
      swiped.current = false
    }, 80)
    if (dx > SWIPE_AWAY_PX) close("swipe")
    else setDx(0)
  }

  const title = toastText(toast.title)
  const description = phase.stalled ? t("toasts.stillWorking") : toastText(toast.description)
  const action = toast.action
  const cancel = toast.cancel
  const details = opensRecent && toast.type === "error" && Boolean(description)
  const style = phase.leaving === "swipe"
    ? { translate: "calc(100% + 2rem) 0", transition: "translate 180ms ease-in" }
    : dx > 0
      ? { translate: `${dx}px 0`, transition: "none" }
      : undefined

  return (
    <div
      role={toast.type === "error" ? "alert" : "status"}
      inert={!lead}
      style={style}
      className={cn(
        "w-full touch-pan-y overflow-hidden rounded-lg border bg-card text-card-foreground select-none",
        "shadow-[0_1px_2px_rgb(0_0_0/0.06),0_14px_28px_-12px_rgb(0_0_0/0.22)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.32),0_14px_28px_-12px_rgb(0_0_0/0.72)]",
        "[transition:opacity_150ms_linear,translate_200ms_ease-out] starting:opacity-0 starting:-translate-y-1.5 lg:starting:translate-y-2",
        "motion-reduce:starting:translate-y-0 motion-reduce:[transition:opacity_120ms_linear]",
        lead ? "pointer-events-auto relative" : "pointer-events-none absolute top-0 right-0 lg:top-auto lg:bottom-0",
        phase.leaving === "swipe" ? "opacity-100" : !lead && "opacity-0"
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClick={event => {
        if (!opensRecent || swiped.current) return
        if (event.target instanceof Element && event.target.closest("button, a")) return
        openRecentToasts()
      }}
    >
      <div className={cn("grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 py-3 pr-2 pl-3.5", opensRecent && "cursor-pointer")}>
        <span className={cn("mt-0.5 [&>svg]:size-4", TONE[toast.type ?? ""] ?? "text-muted-foreground")}>
          {toast.icon ?? <StatusIcon type={toast.type} />}
        </span>
        <div className="grid min-w-0 gap-0.5">
          <div className="line-clamp-3 text-sm leading-5 font-medium break-words">{title}</div>
          {description ? <div className="line-clamp-2 text-xs leading-4 break-words text-muted-foreground">{description}</div> : null}
        </div>
        <div className="-my-1 flex items-center gap-1.5">
          {more > 0 ? (
            <button
              type="button"
              className={cn(badgeVariants({ variant: "secondary" }), "cursor-pointer tabular-nums")}
              aria-label={t("toasts.more", { count: more })}
              disabled={!opensRecent}
              onClick={openRecentToasts}
            >
              +{more}
            </button>
          ) : null}
          <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label={t("actions.close")} onClick={() => close("fade")}>
            <X />
          </Button>
        </div>
        {action || cancel || details ? (
          <div className="col-start-2 mt-1.5 -mb-1 -ml-2 flex flex-wrap gap-1">
            {isToastAction(action) ? (
              <Button
                variant="ghost"
                size="xs"
                className="px-2"
                onClick={event => {
                  action.onClick(event)
                  if (event.defaultPrevented) return
                  finishToast(toast.id)
                  onRelease()
                }}
              >
                {action.label}
              </Button>
            ) : action}
            {isToastAction(cancel) ? (
              <Button
                variant="ghost"
                size="xs"
                className="px-2 text-muted-foreground"
                onClick={event => {
                  cancel.onClick(event)
                  close("fade")
                }}
              >
                {cancel.label}
              </Button>
            ) : cancel}
            {details ? (
              <Button variant="ghost" size="xs" className="px-2 text-muted-foreground" onClick={openRecentToasts}>
                {t("toasts.details")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {Number.isFinite(life) ? <Hairline key={`${toast.type}:${life}`} id={toast.id} life={life} held={held} /> : null}
    </div>
  )
}

function RecentList({ entries }: { entries: readonly RecentToast[] }) {
  const { t } = useTranslation("common")
  const now = useNow()
  const canReport = useProblemReportsAvailable()

  function reportAction(entry: RecentToast) {
    const error = toastErrorText(entry)
    if (!error) return null
    return (
      <Button
        size="xs"
        variant="ghost"
        className="-ml-2 justify-self-start"
        aria-haspopup="dialog"
        onClick={() => {
          closeRecentToasts()
          openProblemReport({ startedFrom: "menu", error })
        }}
      >
        {t("problemReports.reportThis")}
      </Button>
    )
  }

  return (
    <>
      <div className="sticky top-0 flex items-center justify-between border-b bg-popover py-1.5 pr-1.5 pl-3">
        <span className="text-sm font-medium">{t("toasts.recent.title")}</span>
        <span className="flex items-center gap-1">
          {entries.length > 0 ? (
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={clearRecentToasts}>
              {t("toasts.recent.clear")}
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" aria-label={t("actions.close")} onClick={closeRecentToasts}>
            <X />
          </Button>
        </span>
      </div>
      {entries.length > 0 ? (
        <ul className="divide-y">
          {entries.map(entry => (
            <li key={entry.id} className={cn("grid grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-2.5 px-3 py-2.5", entry.unread && "bg-destructive/8")}>
              <span className={cn("mt-0.5 [&>svg]:size-4", TONE[entry.type ?? ""] ?? "text-muted-foreground")}>
                <StatusIcon type={entry.type} />
              </span>
              <div className="grid min-w-0 gap-0.5">
                <div className="text-sm leading-5 font-medium break-words">{entry.title}</div>
                {entry.description ? <div className="text-xs leading-4 break-words whitespace-pre-wrap text-muted-foreground">{entry.description}</div> : null}
                {canReport && reportAction(entry)}
              </div>
              <time className="text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums">
                {now - entry.at < 60_000 ? t("toasts.recent.now") : formatNarrowAge(now - entry.at)}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="p-3 text-xs text-muted-foreground">{t("toasts.recent.empty")}</p>
      )}
    </>
  )
}

const Toaster = () => {
  const { t } = useTranslation("common")
  const { toasts } = useSonner()
  const center = useSyncExternalStore(subscribeToastCenter, readToastCenter)
  const hidden = useSyncExternalStore(subscribeVisibility, readHidden)
  const formOpen = useSyncExternalStore(subscribeForms, formIsOpen)
  const [incognito] = useIncognitoMode()
  const below = useMediaQuery(BELOW_LG_QUERY)
  const [hovered, setHovered] = useState(false)
  const grace = useRef<number | undefined>(undefined)

  const held = hovered || center.recentOpen || hidden
  useToastCenter(toasts, held, incognito)

  const hold = () => {
    window.clearTimeout(grace.current)
    setHovered(true)
  }
  const release = () => {
    window.clearTimeout(grace.current)
    grace.current = window.setTimeout(() => setHovered(false), HOLD_GRACE_MS)
  }

  const staying = toasts.filter(toast => phaseOf(center, toast.id).leaving === null)
  const lead = center.recentOpen ? undefined : staying[0]
  const drawn = toasts.filter(toast => toast === staying[0] || toast === staying[1] || phaseOf(center, toast.id).leaving !== null)
  const unread = formOpen ? 0 : unreadFailures(center, toasts)

  return (
    <Popover
      open={center.recentOpen}
      onOpenChange={open => {
        if (!open) closeRecentToasts()
      }}
    >
      <PopoverAnchor asChild>
        <section
          aria-label={t("toasts.region")}
          aria-live="polite"
          className="pointer-events-none fixed top-[calc(env(safe-area-inset-top)+3rem)] right-4 z-[100] flex w-[min(22.375rem,calc(100vw-2rem))] flex-col items-end gap-1.5 lg:top-auto lg:right-6 lg:bottom-[calc(var(--toast-clearance,0.75rem)+0.75rem)] lg:w-[22.25rem] lg:flex-col-reverse"
          onPointerEnter={hold}
          onPointerMove={hold}
          onPointerLeave={release}
          onPointerDown={event => {
            event.stopPropagation()
            hold()
          }}
          onPointerUp={event => {
            if (event.pointerType !== "mouse") release()
          }}
        >
          <div className="relative w-full">
            {drawn.map(toast => (
              <Notice
                key={toast.id}
                toast={toast}
                phase={phaseOf(center, toast.id)}
                lead={toast === lead}
                held={held}
                more={staying.length - 1}
                opensRecent={!formOpen && !incognito}
                onRelease={release}
              />
            ))}
          </div>
          {unread > 0 && !center.recentOpen ? (
            <button
              type="button"
              className={cn(badgeVariants({ variant: "destructive" }), "pointer-events-auto cursor-pointer tabular-nums")}
              onClick={openRecentToasts}
            >
              {t("toasts.failed", { count: unread })}
            </button>
          ) : null}
        </section>
      </PopoverAnchor>
      <PopoverContent
        side={below ? "bottom" : "top"}
        align="end"
        sideOffset={0}
        collisionPadding={8}
        aria-label={t("toasts.recent.title")}
        className="z-[100] max-h-[min(28rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain p-0"
        onFocusOutside={event => event.preventDefault()}
      >
        <RecentList entries={center.recent} />
      </PopoverContent>
    </Popover>
  )
}

export { Toaster }
