/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { BottomSheet } from "@/components/kit/ResponsiveDialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { cn } from "@/lib/utils"
import type { LatestRelease } from "@/types"
import { AlertTriangle, ExternalLink } from "lucide-react"
import { useMemo, type AnimationEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { InlineMarkdown, ReleaseMarkdown } from "./ReleaseMarkdown"
import { changeAreaKeys } from "./areas"
import { groupChanges, parseReleaseNotes, type ChangeGroup, type Highlight } from "./release-notes"

const repoUrl = "https://github.com/autobrr/qui"

export interface WhatsNewDialogProps {
  release: LatestRelease
  currentVersion?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  action?: ReactNode
}

export function WhatsNewDialog({ release, currentVersion, open, onOpenChange, action }: WhatsNewDialogProps) {
  const { t } = useTranslation("common")
  const phone = useIsPhone()

  const released = formatRelativeTime(release.published_at)
  const title = t("whatsNew.title", { version: release.tag_name })
  const description = currentVersion
    ? t("whatsNew.releasedWithCurrent", { when: released, version: currentVersion })
    : t("whatsNew.released", { when: released })
  const fullNotes = (
    <a href={release.html_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline">
      {t("whatsNew.fullNotes")}
      <ExternalLink className="h-3.5 w-3.5" />
    </a>
  )

  if (phone) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        footer={<div className="flex flex-col-reverse items-center gap-3">{fullNotes}{action}</div>}
      >
        <ReleaseNotesBody body={release.body ?? ""} />
      </BottomSheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(44rem,85dvh)] w-full max-w-[95vw] flex-col gap-0 p-0 !top-[7.5dvh] !translate-y-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 gap-1 border-b px-6 pt-5 pr-12 pb-4 text-left max-md:px-4">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 max-md:px-4">
          <ReleaseNotesBody body={release.body ?? ""} />
        </div>
        <div className="flex shrink-0 flex-col-reverse items-center gap-3 border-t px-6 py-3 max-md:px-4 sm:flex-row sm:justify-between">
          {fullNotes}
          {action}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ReleaseNotesBody({ body }: { body: string }) {
  const { t } = useTranslation("common")
  const notes = useMemo(() => parseReleaseNotes(body), [body])
  const empty = notes.sections.length === 0 && notes.groups.length === 0
  return (
    <div className="flex flex-col gap-6">
      {empty && <p className="text-sm text-muted-foreground">{t("whatsNew.empty")}</p>}

      {notes.sections.map(section => section.tone === "notice" ? (
        <Alert key={section.title} variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{section.title}</AlertTitle>
          <AlertDescription>
            <ReleaseMarkdown markdown={section.markdown} />
          </AlertDescription>
        </Alert>
      ) : (
        <section key={section.title} className="flex flex-col gap-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{section.title}</h3>
          {section.highlights ? <HighlightList highlights={section.highlights} /> : <ReleaseMarkdown markdown={section.markdown} />}
          {section.highlights && section.afterHighlights && <ReleaseMarkdown markdown={section.afterHighlights} />}
        </section>
      ))}

      {notes.groups.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("whatsNew.allChanges")}</h3>
          <Accordion type="multiple">
            {notes.groups.map(group => <ChangeGroupItem key={group.kind} group={group} />)}
          </Accordion>
          {notes.contributors.length > 0 && (
            <p className="pt-2 text-xs text-muted-foreground">
              {t("whatsNew.contributors")}{" "}
              {notes.contributors.map((author, index) => (
                <span key={author}>
                  {index > 0 && ", "}
                  <a href={`https://github.com/${author}`} target="_blank" rel="noopener noreferrer" className="text-foreground hover:underline">@{author}</a>
                </span>
              ))}
            </p>
          )}
        </section>
      )}
    </div>
  )
}

function HighlightList({ highlights }: { highlights: Highlight[] }) {
  return (
    <ol className="flex flex-col">
      {highlights.map((highlight, index) => (
        <li key={highlight.title} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-4">
          <div className="flex flex-col items-center pt-1.5">
            <span className="size-2.5 shrink-0 rounded-full bg-muted-foreground/50" />
            {index < highlights.length - 1 && <span className="mt-2 w-px flex-1 bg-border" />}
          </div>
          <div className={cn("flex min-w-0 flex-col gap-2", index < highlights.length - 1 && "pb-8")}>
            <h4 className="text-base font-semibold leading-snug text-foreground">{highlight.title}</h4>
            <ReleaseMarkdown markdown={highlight.markdown} />
          </div>
        </li>
      ))}
    </ol>
  )
}

function revealOpenedGroup(event: AnimationEvent<HTMLDivElement>) {
  const content = event.currentTarget
  if (event.target !== content || content.dataset.state !== "open") return
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  content.closest("[data-slot=accordion-item]")?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" })
}

function ChangeGroupItem({ group }: { group: ChangeGroup }) {
  const { t } = useTranslation("common")
  const general = t("whatsNew.general")
  const areaOf = (scope: string) => {
    const key = changeAreaKeys[scope]
    return key ? t(key) : general
  }
  return (
    <AccordionItem value={group.kind} className="scroll-mt-2">
      <AccordionTrigger className="py-3 hover:no-underline">
        <span className="flex items-center gap-2">
          {t(`whatsNew.groups.${group.kind}`)}
          <span className="tabular-nums text-muted-foreground">{group.changes.length}</span>
        </span>
      </AccordionTrigger>
      <AccordionContent className="flex flex-col gap-4" onAnimationEnd={revealOpenedGroup}>
        {groupChanges(group.changes, areaOf, general).map(([area, changes]) => (
          <div key={area} className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <div className="truncate text-sm font-medium text-muted-foreground">{area}</div>
            <ul className="flex flex-col gap-1.5">
              {changes.map(change => (
                <li key={`${change.pr ?? ""}${change.summary}`} className="text-sm">
                  <InlineMarkdown markdown={change.summary} />
                  {change.pr && (
                    <a href={`${repoUrl}/pull/${change.pr}`} target="_blank" rel="noopener noreferrer" className="ml-2 inline-block rounded bg-muted px-1.5 align-[1px] text-xs font-medium tabular-nums text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                      #{change.pr}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </AccordionContent>
    </AccordionItem>
  )
}
