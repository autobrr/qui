/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cn } from "@/lib/utils"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"

import { runOutcome, type OutcomePart, type RunFacts } from "./run-facts"
import { SOURCE_STATE_KEY, SOURCE_STATE_TONE, useRunText } from "./run-text"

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

function Separator({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("text-muted-foreground", className)}> · </span>
}

export function RunOutcome({ facts, className }: { facts: RunFacts; className?: string }) {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const outcome = runOutcome(facts)
  const parts = (list: OutcomePart[]) => list.map((part, index) => (
    <Fragment key={part.kind}>
      {index > 0 && <Separator />}
      <span className={cn(PART_TONE[part.kind], facts.recheckCounts && "inline-block")}>{text.part(part)}</span>
    </Fragment>
  ))

  const headed = (heading: string, tone: string, list: OutcomePart[], bold = false, breaks = false) => (
    <span className={cn("tabular-nums", bold && "font-medium", className)}>
      <span className={cn(tone, breaks && "@max-sm:block")}>{heading}</span>
      {list.length > 0 && <Separator className={cn(breaks && "@max-sm:hidden")} />}
      {parts(list)}
    </span>
  )

  switch (outcome.kind) {
    case "quiet":
      return <span className={cn("text-muted-foreground", className)}>{t("runHistory.outcome.nothingNew")}</span>
    case "failed":
      return headed(t("runHistory.outcome.failed"), "text-destructive", outcome.parts, true)
    case "running":
      return headed(t("runHistory.outcome.running"), "text-info", outcome.parts)
    case "canceled":
      return headed(t("runHistory.outcome.canceled"), "text-muted-foreground", outcome.parts)
    case "warnings":
      return headed(t("runHistory.outcome.warnings"), "text-warning", outcome.parts, true, true)
    case "source":
      return headed(t(SOURCE_STATE_KEY[outcome.state]), outcome.state === "stopped" ? "text-warning" : SOURCE_STATE_TONE[outcome.state], outcome.parts)
    case "counts":
      return <span className={cn("font-medium tabular-nums", className)}>{parts(outcome.parts)}</span>
  }
}
