/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { UseQueryResult } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import type { FormEvent, ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { useShownSectionTitle } from "@/components/layout/shown-section"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldHelp } from "@/components/ui/field-help"
import { cn } from "@/lib/utils"

import { Placeholder, type PlaceholderShape } from "./Placeholder"

type SectionQuery = Pick<UseQueryResult, "isLoading" | "isLoadingError" | "error" | "refetch"> & Partial<Pick<UseQueryResult, "isRefetchError">>

export interface SectionSubmit {
  label: string
  onSubmit: () => void
  pending?: boolean
  pendingLabel?: string
  disabled?: boolean
  dirty?: boolean
}

interface SectionProps {
  title: ReactNode
  description?: ReactNode
  help?: ReactNode
  actions?: ReactNode
  submit?: SectionSubmit
  footer?: ReactNode
  queries?: readonly SectionQuery[]
  loadingShape?: PlaceholderShape
  placeholder?: ReactNode
  id?: string
  children?: ReactNode
}

const PAD = "px-6 max-sm:px-4"

export function Section({ title, description, help, actions, submit, footer, queries = [], loadingShape = "list", placeholder, id, children }: SectionProps) {
  const { t } = useTranslation("common")
  const repeatsPageTitle = title === useShownSectionTitle()
  const failed = queries.filter((query) => query.isLoadingError)
  const loading = failed.length === 0 && queries.some((query) => query.isLoading)
  const ready = failed.length === 0 && !loading
  const stale = ready ? queries.filter((query) => query.isRefetchError) : []
  const blocked = !ready || submit?.disabled === true || submit?.dirty === false

  const content = (children || queries.length > 0) && (
    <CardContent className={`space-y-6 ${PAD}`}>
      {failed.length > 0 ? <SectionError queries={failed} /> : loading ? (placeholder ?? <Placeholder shape={loadingShape} />) : children}
      {stale.length > 0 && <SectionStale queries={stale} />}
    </CardContent>
  )
  const bottom = (footer || submit) && (
    <CardFooter className={`gap-3 ${PAD} max-sm:flex-col max-sm:items-stretch`}>
      {footer && <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">{footer}</div>}
      {submit?.dirty && (
        <span role="status" className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", !footer && "ml-auto")}>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          {t("kit.unsaved")}
        </span>
      )}
      {submit && (
        <Button type="submit" className={cn("max-sm:h-11 max-sm:w-full", !submit.dirty && "ml-auto")} pending={submit.pending} disabled={blocked}>
          {submit.pending && submit.pendingLabel ? submit.pendingLabel : submit.label}
        </Button>
      )}
    </CardFooter>
  )

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (submit && !blocked && !submit.pending) submit.onSubmit()
  }

  return (
    <Card id={id} className="scroll-mt-6 max-sm:gap-5 max-sm:py-5">
      <CardHeader className={`${PAD} max-sm:has-data-[slot=card-action]:grid-cols-1`}>
        <CardTitle className={repeatsPageTitle ? "sr-only" : undefined}>{title}</CardTitle>
        {(description || help) && (
          <CardDescription className="flex items-center gap-1.5">
            {description && <span>{description}</span>}
            {help && <FieldHelp>{help}</FieldHelp>}
          </CardDescription>
        )}
        {actions && (
          <CardAction className="flex gap-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:mt-2 max-sm:justify-self-stretch max-sm:*:h-10 max-sm:*:flex-1">
            {actions}
          </CardAction>
        )}
      </CardHeader>
      {submit ? (
        <form onSubmit={handleSubmit} className="contents" noValidate>
          {content}
          {bottom}
        </form>
      ) : (
        <>
          {content}
          {bottom}
        </>
      )}
    </Card>
  )
}

function SectionStale({ queries }: { queries: readonly SectionQuery[] }) {
  const { t } = useTranslation("common")

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
        {t("kit.refreshFailed")}
      </span>
      <Button type="button" variant="outline" size="xs" className="max-sm:h-9" onClick={() => queries.forEach((query) => void query.refetch())}>
        <RefreshCw />
        {t("kit.retry")}
      </Button>
    </div>
  )
}

export function SectionError({ queries }: { queries: readonly SectionQuery[] }) {
  const { t } = useTranslation("common")
  const detail = queries.map((query) => query.error).find((error) => error instanceof Error && error.message) as Error | undefined

  return (
    <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-destructive">{t("kit.loadFailed")}</p>
        {detail && <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail.message}</p>}
      </div>
      <Button type="button" variant="outline" size="sm" className="max-sm:h-10" onClick={() => queries.forEach((query) => void query.refetch())}>
        <RefreshCw />
        {t("kit.retry")}
      </Button>
    </div>
  )
}
