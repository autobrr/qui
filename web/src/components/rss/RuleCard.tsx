/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { MoreHorizontal, Pencil, Rss, Search, Tag, Trash2 } from "lucide-react"
import { useId } from "react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { cn } from "@/lib/utils"
import type { RSSAutoDownloadRule } from "@/types"
import { termCount } from "./rule-form"

interface RuleCardProps {
  name: string
  rule: RSSAutoDownloadRule
  isSelected: boolean
  onSelect: () => void
  onPreviewIntent: () => void
  onToggle: () => void
  onEdit: () => void
  onRemove: () => void
}

export function RuleCard({ name, rule, isSelected, onSelect, onPreviewIntent, onToggle, onEdit, onRemove }: RuleCardProps) {
  const { t } = useTranslation("rss")
  const nameId = useId()
  const category = rule.torrentParams?.category || rule.assignedCategory
  const feedCount = rule.affectedFeeds.length

  const filterParts = [
    rule.mustContain && t("rules.summary.match", { count: termCount(rule.mustContain) }),
    rule.mustNotContain && t("rules.summary.exclude", { count: termCount(rule.mustNotContain) }),
    rule.episodeFilter && t("rules.summary.episodes", { filter: rule.episodeFilter }),
  ].filter(Boolean)
  const filterSummary = filterParts.join(" · ") || t("rules.noFilters")

  return (
    <div className={cn("flex items-center gap-3 rounded-md border px-3 py-2 transition-colors", isSelected ? "border-primary bg-accent" : "border-border hover:bg-accent")}>
      <Switch checked={rule.enabled} onCheckedChange={onToggle} aria-labelledby={nameId} />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <TruncatedText id={nameId} className={cn("text-sm", rule.enabled ? "font-medium" : "text-muted-foreground")}>
            {name}
          </TruncatedText>
          {rule.useRegex && <Badge variant="outline" size="sm">{t("rules.regexBadge")}</Badge>}
          {rule.smartFilter && <Badge variant="secondary" size="sm">{t("rules.smartBadge")}</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <TruncatedText>{filterSummary}</TruncatedText>
          {category && (
            <span className="flex min-w-0 items-center gap-1">
              <span aria-hidden="true">·</span>
              <Tag aria-hidden="true" className="size-3 shrink-0" />
              <TruncatedText>{category}</TruncatedText>
            </span>
          )}
          {feedCount > 0 ? (
            <span className="flex items-center gap-1">
              <span aria-hidden="true">·</span>
              <Rss aria-hidden="true" className="size-3 shrink-0" />
              <span>{t("feeds.feedCount", { count: feedCount })}</span>
            </span>
          ) : (
            <Badge variant="warning" size="sm">{t("rules.noFeeds")}</Badge>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("rules.previewMatches")}
              aria-describedby={nameId}
              onClick={onSelect}
              onPointerEnter={onPreviewIntent}
              onFocus={onPreviewIntent}
            >
              <Search className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("rules.previewMatches")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7" aria-label={t("rules.editRule")} aria-describedby={nameId} onClick={onEdit}>
              <Pencil className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("rules.editRule")}</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7" aria-label={t("common:kit.moreActions")} aria-describedby={nameId}>
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onClick={onRemove}>
              <Trash2 />
              {t("rules.removeRule")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
