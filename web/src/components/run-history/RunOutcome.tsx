/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cn } from "@/lib/utils"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"

import { runOutcome, type OutcomePart, type RunFacts } from "./run-facts"
import { useRunText } from "./run-text"

const PART_TONE: Record<OutcomePart["kind"], string> = {
  added: "text-foreground",
  wouldAdd: "text-foreground",
  seeding: "text-success",
  incomplete: "text-warning",
  checking: "text-info",
  unavailable: "text-muted-foreground",
  failed: "text-destructive",
  stranded: "text-warning",
}

function Separator() {
  return <span aria-hidden="true" className="text-muted-foreground"> · </span>
}

export function RunOutcome({ facts, className }: { facts: RunFacts; className?: string }) {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const outcome = runOutcome(facts)
  const parts = (list: OutcomePart[]) => list.map((part, index) => (
    <Fragment key={part.kind}>
      {index > 0 && <Separator />}
      <span className={cn(PART_TONE[part.kind], facts.library?.recheckCounts && "inline-block")}>{text.part(part)}</span>
    </Fragment>
  ))

  switch (outcome.kind) {
    case "quiet":
      return <span className={cn("text-muted-foreground", className)}>{t("runHistory.outcome.nothingNew")}</span>
    case "failed":
    case "running":
      return (
        <span className={cn("tabular-nums", outcome.kind === "failed" && "font-medium", className)}>
          <span className={outcome.kind === "failed" ? "text-destructive" : "text-info"}>{t(outcome.kind === "failed" ? "runHistory.outcome.failed" : "runHistory.outcome.running")}</span>
          {outcome.parts.length > 0 && <Separator />}
          {parts(outcome.parts)}
        </span>
      )
    case "canceled":
      return (
        <span className={cn("tabular-nums", className)}>
          <span className="text-muted-foreground">{t("runHistory.outcome.canceled")}</span>
          {outcome.parts.length > 0 && <Separator />}
          {parts(outcome.parts)}
        </span>
      )
    case "counts":
      return <span className={cn("font-medium tabular-nums", className)}>{parts(outcome.parts)}</span>
  }
}
