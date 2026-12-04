/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertCircle, FileText } from "lucide-react"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { ListPlaceholder } from "@/components/kit/Placeholder"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { TruncatedText } from "@/components/ui/truncated-text"
import { useRSSDraftMatchingArticles, useRSSMatchingArticles } from "@/hooks/useRSS"
import { feedTitleByURL } from "@/lib/rss-tree"
import type { RSSAutoDownloadRule, RSSItems } from "@/types"

interface RulePreviewSheetProps {
  instanceId: number
  ruleName?: string
  draft?: RSSAutoDownloadRule
  feedsData: RSSItems | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function RulePreviewSheet({ instanceId, ruleName, draft, feedsData, open, onOpenChange }: RulePreviewSheetProps) {
  const { t } = useTranslation("rss")
  const saved = useRSSMatchingArticles(instanceId, ruleName ?? "", { enabled: !!ruleName && !draft })
  const drafted = useRSSDraftMatchingArticles(instanceId, draft)
  const { data: matchingArticles, isLoading, isError } = draft ? drafted : saved
  const titles = useMemo(() => feedTitleByURL(feedsData), [feedsData])
  const groups = Object.entries(matchingArticles ?? {})

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:w-[500px] sm:max-w-[500px]">
        <SheetHeader>
          <SheetTitle>{t("rulePreview.title")}</SheetTitle>
          <SheetDescription>{draft ? t("rulePreview.draftDescription") : t("rulePreview.description", { ruleName })}</SheetDescription>
        </SheetHeader>
        <div className="mt-4 flex min-h-0 flex-1 flex-col" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
          {isLoading ? (
            <ListPlaceholder rows={5} className="px-4" />
          ) : isError ? (
            <div role="alert" className="flex flex-col items-center justify-center py-12 text-destructive">
              <AlertCircle className="mb-4 size-12" />
              <p>{t("rulePreview.failed")}</p>
            </div>
          ) : groups.length > 0 ? (
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-4 px-4">
                {groups.map(([feedUrl, articles]) => (
                  <section key={feedUrl} aria-label={titles.get(feedUrl) ?? feedUrl}>
                    <div className="mb-2 flex items-baseline gap-2 text-sm font-medium text-muted-foreground">
                      <TruncatedText className="min-w-0 flex-1" tooltipContent={titles.has(feedUrl) ? feedUrl : undefined}>
                        {titles.get(feedUrl) ?? feedUrl}
                      </TruncatedText>
                      <span className="shrink-0 text-xs font-normal tabular-nums">{t("rulePreview.matches", { count: articles.length })}</span>
                    </div>
                    <div className="space-y-1">
                      {articles.map((title, idx) => (
                        <div key={idx} className="rounded bg-muted px-2 py-1 text-sm [overflow-wrap:anywhere]">
                          {title}
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </ScrollArea>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <FileText className="mb-4 size-12" />
              <p>{t("rulePreview.noMatching")}</p>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
