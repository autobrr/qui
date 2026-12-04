/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { openCommandPalette } from "@/components/command-palette/open"
import { Button } from "@/components/ui/button"
import { useIsAuthed } from "@/hooks/useIsAuthed"
import { AppLayout } from "@/layouts/AppLayout"
import { Logo } from "@/components/ui/Logo"
import { cn } from "@/lib/utils"
import { Link, useLocation } from "@tanstack/react-router"
import { Search } from "lucide-react"
import { useTranslation } from "react-i18next"

export function NotFound({ inShell = false }: { inShell?: boolean }) {
  const { t } = useTranslation("common")
  const pathname = useLocation({ select: (location) => location.pathname })

  return (
    <div className={cn("flex items-center px-4 py-12 sm:px-6 md:px-8 lg:px-12 xl:px-16", inShell ? "min-h-full" : "min-h-screen")}>
      <div className="w-full space-y-6 text-center">
        <div className="flex items-center justify-center mb-8">
          <Logo className="h-16 w-16 sm:h-20 sm:w-20" />
        </div>

        <div className="space-y-3">
          <h1 className="text-4xl font-bold tracking-tighter sm:text-5xl">{t("notFound.title")}</h1>
          <p className="text-muted-foreground">{t("notFound.subtitle")}</p>
          <p className="text-sm text-muted-foreground">
            {t("notFound.path")} <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">{pathname}</code>
          </p>
        </div>

        <div className="text-muted-foreground max-w-2xl mx-auto">
          <p>{t("notFound.bugReport")}</p>
          <p>
            {t("notFound.reportTo")}{" "}
            <a
              href="https://github.com/autobrr/qui/discussions/new?category=issue-triage"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:text-primary/80 underline font-medium underline-offset-2 transition-colors"
            >
              {t("notFound.githubRepository")}
            </a>
            .
          </p>
          <p className="pt-6">{t("notFound.getBackOnTrack")}</p>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild size="lg">
            <Link to="/">
              {t("notFound.returnToDashboard")}
            </Link>
          </Button>
          {inShell && (
            <Button variant="outline" size="lg" aria-haspopup="dialog" onClick={() => openCommandPalette()}>
              <Search aria-hidden="true" />
              {t("notFound.openPalette")}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

export function InShellNotFound() {
  return <NotFound inShell />
}

export function ShellNotFound() {
  const signedIn = useIsAuthed()

  if (!signedIn) return <NotFound />

  return (
    <AppLayout>
      <NotFound inShell />
    </AppLayout>
  )
}
