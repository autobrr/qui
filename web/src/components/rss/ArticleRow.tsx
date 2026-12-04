/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Check, ChevronRight, ExternalLink, FilePlus } from "lucide-react"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { renderTextWithLinks } from "@/lib/linkUtils"
import { cn } from "@/lib/utils"
import type { RSSArticle } from "@/types"
import { stripHtml } from "./strip-html"

interface ArticleRowProps {
  article: RSSArticle
  formatDate: (date: Date) => string
  onMarkAsRead: () => void
  onDownload: (torrentURL: string) => void
}

function IconAction({ label, onClick, href, children }: { label: string; onClick?: () => void; href?: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Button variant="ghost" size="icon" className="size-7" asChild>
            <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>{children}</a>
          </Button>
        ) : (
          <Button variant="ghost" size="icon" className="size-7" onClick={onClick} aria-label={label}>{children}</Button>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function ArticleRow({ article, formatDate, onMarkAsRead, onDownload }: ArticleRowProps) {
  const { t } = useTranslation("rss")
  const [open, setOpen] = useState(false)
  const formattedDate = article.date ? formatDate(new Date(article.date)) : ""
  const torrentURL = article.torrentURL
  const hasDetails = Boolean(article.description || article.author)

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div
        className={cn(
          "group grid grid-cols-[1fr_auto] items-center gap-2 rounded-md border border-border px-3 py-2 transition-colors hover:bg-accent hover:text-accent-foreground",
          article.isRead && "border-transparent text-muted-foreground"
        )}
      >
        <CollapsibleTrigger className="min-w-0 text-left">
          {open ? (
            <p className={cn("text-sm leading-snug [overflow-wrap:anywhere]", !article.isRead && "font-medium")}>{article.title}</p>
          ) : (
            <TruncatedText className={cn("block text-sm leading-snug", !article.isRead && "font-medium")}>{article.title}</TruncatedText>
          )}
          <span className="text-xs text-muted-foreground">{formattedDate}</span>
        </CollapsibleTrigger>
        <div className="flex shrink-0 items-center gap-0.5">
          {hasDetails && (
            <IconAction label={t("feeds.toggleDetails")} onClick={() => setOpen(!open)}>
              <ChevronRight className={cn("text-muted-foreground transition-transform", open && "rotate-90")} />
            </IconAction>
          )}
          {torrentURL && (
            <IconAction label={t("feeds.addTorrent")} onClick={() => onDownload(torrentURL)}>
              <FilePlus className="text-muted-foreground" />
            </IconAction>
          )}
          {article.link && article.link !== torrentURL && (
            <IconAction label={t("feeds.openLink")} href={article.link}>
              <ExternalLink className="text-muted-foreground" />
            </IconAction>
          )}
          {!article.isRead && (
            <IconAction label={t("feeds.markAsRead")} onClick={onMarkAsRead}>
              <Check className="text-muted-foreground" />
            </IconAction>
          )}
        </div>
      </div>
      {hasDetails && (
        <CollapsibleContent>
          <div className="px-3 pt-1 pb-3 text-sm text-muted-foreground">
            {article.description && <p className="whitespace-pre-wrap">{renderTextWithLinks(stripHtml(article.description))}</p>}
            {article.author && <p className="mt-1 text-xs">{t("feeds.byAuthor", { author: article.author })}</p>}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}
