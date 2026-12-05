/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { CardFooter } from "@/components/ui/card"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { RunState } from "@/lib/run-state"
import { cn } from "@/lib/utils"
import { XCircle } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

interface RunFooterProps {
  state: RunState
  runLabel: string
  runIcon: ReactNode
  runPending?: boolean
  runHelp?: string
  onRun: () => void
  onCancel: () => void
  cancelDialog: { title: string; description: string }
  options?: ReactNode
  children: ReactNode
}

export function RunFooter({ state, runLabel, runIcon, runPending = false, runHelp, onRun, onCancel, cancelDialog, options, children }: RunFooterProps) {
  const { t } = useTranslation("crossseed")
  const [confirmOpen, setConfirmOpen] = useState(false)
  const busy = state.kind === "running" || state.kind === "cancelling"
  const blocked = state.kind === "blocked"

  return (
    <CardFooter className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3">
        {busy ? (
          <Button
            variant="outline"
            className="min-h-11 md:min-h-9"
            onClick={() => setConfirmOpen(true)}
            pending={state.kind === "cancelling"}
          >
            <XCircle className="mr-2 h-4 w-4" />
            {t(state.kind === "cancelling" ? "automation.stopping" : "automation.cancel")}
          </Button>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className={cn("inline-flex", blocked && "cursor-not-allowed")}>
                <Button
                  variant="outline"
                  className="min-h-11 md:min-h-9"
                  onClick={onRun}
                  pending={runPending}
                  disabled={blocked}
                >
                  {runIcon}
                  {runLabel}
                </Button>
              </span>
            </TooltipTrigger>
            {(blocked || runHelp) && (
              <TooltipContent align="start" className="max-w-xs text-xs">
                {blocked ? state.reason : runHelp}
              </TooltipContent>
            )}
          </Tooltip>
        )}
        {state.kind === "running" && state.note && <span className="text-sm text-muted-foreground">{state.note}</span>}
        {options}
      </div>
      {children}

      <CancelRunDialog open={confirmOpen} onOpenChange={setConfirmOpen} onCancel={onCancel} {...cancelDialog} />
    </CardFooter>
  )
}

interface CancelRunDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCancel: () => void
  title: string
  description: string
}

export function CancelRunDialog({ open, onOpenChange, onCancel, title, description }: CancelRunDialogProps) {
  const { t } = useTranslation("crossseed")
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancelDialog.keepRunning")}</AlertDialogCancel>
          <AlertDialogAction onClick={onCancel} variant="destructive">
            {t("cancelDialog.cancelRun")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
