/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ACTION_LABEL_KEYS } from "@/lib/workflow-utils"
import type { ImportLine, ImportNote, ImportProblem, ImportTarget, SkipReason } from "@/lib/workflow-import"
import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from "lucide-react"
import { useTranslation } from "react-i18next"

const PROBLEM_KEYS: Record<ImportProblem, string> = {
  selectionOff: "preferences.workflowsOverview.instanceImport.selectionOff",
  globalOnly: "preferences.workflowsOverview.instanceImport.globalOnly",
  invalidReference: "preferences.workflowsOverview.instanceImport.invalidReference",
  mappingFailed: "preferences.workflowsOverview.instanceImport.mappingFailed",
  unmapped: "preferences.workflowsOverview.instanceImport.unmapped",
  unreadable: "preferences.workflowsOverview.workflowImport.problems.unreadable",
  invalidJson: "preferences.workflowsOverview.workflowImport.problems.invalidJson",
  wrongShape: "preferences.workflowsOverview.workflowImport.problems.wrongShape",
  emptyList: "preferences.workflowsOverview.workflowImport.problems.emptyList",
  notObject: "preferences.workflowsOverview.workflowImport.problems.notObject",
  missingName: "preferences.workflowsOverview.workflowImport.problems.missingName",
  missingConditions: "preferences.workflowsOverview.workflowImport.problems.missingConditions",
  newerVersion: "preferences.workflowsOverview.workflowImport.problems.newerVersion",
  notPart: "preferences.workflowsOverview.workflowImport.problems.notPart",
  globalNotList: "preferences.workflowsOverview.workflowImport.problems.globalNotList",
}

interface WorkflowImportResultProps {
  lines: ImportLine[]
  importedInto: string | null
  targetName: (target: ImportTarget) => string | null
}

export function WorkflowImportResult({ lines, importedInto, targetName }: WorkflowImportResultProps) {
  const { t } = useTranslation("instances")
  const severalSources = new Set(lines.map(line => line.source)).size > 1
  const imported = lines.filter(line => line.status === "imported").length
  const failed = lines.filter(line => line.status === "failed").length
  const skipped = lines.length - imported - failed
  const skipName = (reason: SkipReason) => {
    if (reason.kind === "workflow") return reason.name
    if (reason.kind === "unknownKey") return reason.key
    return reason.part.kind === "global" ? t("preferences.workflowsOverview.workflowImport.global") : reason.part.name
  }

  const skipText = (reason: SkipReason) => {
    if (reason.kind === "workflow") return t("preferences.workflowsOverview.instanceImport.skipped")
    if (reason.kind === "part") return t("preferences.workflowsOverview.workflowImport.skipped.part", { count: reason.count })
    return t("preferences.workflowsOverview.workflowImport.skipped.unknownKey")
  }

  const noteText = (note: ImportNote) => {
    if (note.kind === "droppedKey") return t("preferences.workflowsOverview.workflowImport.notes.droppedKey", { key: note.key })
    const action = t(ACTION_LABEL_KEYS[note.action])
    return note.action === "externalProgram"
      ? t("preferences.workflowsOverview.workflowImport.notes.programOff", { action })
      : t("preferences.workflowsOverview.workflowImport.notes.targetOff", { action })
  }

  const lineName = (line: ImportLine) => {
    if (line.status === "skipped") return skipName(line.reason)
    if (line.name) return line.name
    if (line.status === "failed" && line.item !== null) return t("preferences.workflowsOverview.workflowImport.item", { source: line.source, item: line.item })
    return line.source
  }

  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="font-medium">
          {importedInto === null
            ? t("preferences.workflowsOverview.workflowImport.summary.importedAny", { count: imported })
            : t("preferences.workflowsOverview.workflowImport.summary.imported", { count: imported, instance: importedInto })}
        </span>
        {failed > 0 && (
          <>
            {" · "}
            <span className="font-medium text-destructive">{t("preferences.workflowsOverview.workflowImport.summary.failed", { count: failed })}</span>
          </>
        )}
        {skipped > 0 && (
          <>
            {" · "}
            <span className="font-medium text-muted-foreground">{t("preferences.workflowsOverview.workflowImport.summary.skipped", { count: skipped })}</span>
          </>
        )}
      </p>
      <ul className="rounded-lg border divide-y">
        {lines.map((line, index) => {
          const hasNotes = line.status === "imported" && line.notes.length > 0
          const target = importedInto === null && line.status !== "skipped" && line.target !== null ? targetName(line.target) : null
          const sideText = [severalSources && (line.status === "skipped" || line.name !== null) ? line.source : null, target].filter(text => text !== null).join(" · ")
          return (
            <li key={index} className="flex items-start gap-2 p-2.5 text-sm">
              {line.status === "skipped" ? (
                <MinusCircle className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" aria-label={t("preferences.workflowsOverview.workflowImport.status.skipped")} />
              ) : line.status === "failed" ? (
                <XCircle className="h-4 w-4 mt-0.5 shrink-0 text-destructive" aria-label={t("preferences.workflowsOverview.workflowImport.status.failed")} />
              ) : hasNotes ? (
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-warning" aria-label={t("preferences.workflowsOverview.workflowImport.status.importedWithNotes")} />
              ) : (
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-success" aria-label={t("preferences.workflowsOverview.workflowImport.status.imported")} />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className={line.status === "skipped" ? "font-medium break-words text-muted-foreground" : "font-medium break-words"}>{line.status === "imported" && line.newName ? line.newName : lineName(line)}</div>
                {line.status === "imported" && line.newName && (
                  <div className="text-xs text-muted-foreground">{t("preferences.workflowsOverview.workflowImport.renamed", { name: line.name })}</div>
                )}
                {line.status === "imported" && line.notes.map((note, noteIndex) => (
                  <div key={noteIndex} className="text-xs text-muted-foreground">{noteText(note)}</div>
                ))}
                {line.status === "skipped" && (
                  <div className="text-xs text-muted-foreground">{skipText(line.reason)}</div>
                )}
                {line.status === "failed" && (
                  <div className="text-xs text-destructive break-words">{line.problem === "server" ? line.detail : t(PROBLEM_KEYS[line.problem], { detail: line.detail })}</div>
                )}
              </div>
              {sideText && (
                <span className="max-w-[40%] shrink-0 truncate text-xs leading-5 text-muted-foreground">{sideText}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
