/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { RSSAutoDownloadRule } from "@/types"

export interface RuleFormState {
  mustContain: string
  mustNotContain: string
  episodeFilter: string
  useRegex: boolean
  smartFilter: boolean
  affectedFeeds: string[]
  savePath: string
  category: string
  tags: string[]
  ignoreDays: number
  contentLayout: string
  addStopped: boolean | null
}

export const DEFAULT_RULE_FORM_STATE: RuleFormState = {
  mustContain: "",
  mustNotContain: "",
  episodeFilter: "",
  useRegex: false,
  smartFilter: false,
  affectedFeeds: [],
  savePath: "",
  category: "",
  tags: [],
  ignoreDays: 0,
  contentLayout: "",
  addStopped: null,
}

export function formStateOf(rule: RSSAutoDownloadRule): RuleFormState {
  return {
    mustContain: rule.mustContain,
    mustNotContain: rule.mustNotContain,
    episodeFilter: rule.episodeFilter ?? "",
    useRegex: rule.useRegex,
    smartFilter: rule.smartFilter,
    affectedFeeds: rule.affectedFeeds,
    savePath: rule.torrentParams?.save_path ?? rule.savePath ?? "",
    category: rule.torrentParams?.category ?? rule.assignedCategory ?? "",
    tags: rule.torrentParams?.tags ?? [],
    ignoreDays: rule.ignoreDays ?? 0,
    contentLayout: rule.torrentParams?.content_layout ?? rule.torrentContentLayout ?? "",
    addStopped: rule.torrentParams?.stopped ?? rule.addPaused ?? null,
  }
}

const NEW_RULE: RSSAutoDownloadRule = {
  enabled: true,
  priority: 0,
  useRegex: false,
  mustContain: "",
  mustNotContain: "",
  affectedFeeds: [],
  ignoreDays: 0,
  smartFilter: false,
  previouslyMatchedEpisodes: [],
}

export function ruleOf(state: RuleFormState, base: RSSAutoDownloadRule = NEW_RULE): RSSAutoDownloadRule {
  return {
    ...base,
    useRegex: state.useRegex,
    mustContain: state.mustContain,
    mustNotContain: state.mustNotContain,
    episodeFilter: state.episodeFilter || undefined,
    affectedFeeds: state.affectedFeeds,
    smartFilter: state.smartFilter,
    ignoreDays: state.ignoreDays,
    torrentParams: {
      ...base.torrentParams,
      save_path: state.savePath || undefined,
      category: state.category || undefined,
      tags: state.tags.length > 0 ? state.tags : undefined,
      content_layout: state.contentLayout || undefined,
      stopped: state.addStopped ?? undefined,
    },
  }
}

export function hasAdvancedValue(state: RuleFormState): boolean {
  return state.episodeFilter !== ""
    || state.smartFilter
    || state.ignoreDays !== 0
    || state.contentLayout !== ""
    || state.addStopped !== null
}

export function termCount(value: string): number {
  return value.split("|").filter(Boolean).length
}
