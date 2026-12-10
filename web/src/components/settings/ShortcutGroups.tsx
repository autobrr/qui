/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ReactNode, Ref } from "react"
import { useTranslation } from "react-i18next"

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import type { FixedKeyRow } from "@/lib/shortcuts/fixed-keys"
import { formatShortcutLabel } from "@/lib/shortcuts/label"
import type { Platform } from "@/lib/shortcuts/press"
import type { VisibleCommandRow } from "./ShortcutCommandRow"
import { GroupHeader } from "./ShortcutGroupHeader"

interface ShortcutGroupBase {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly count: number
  readonly matchCount?: number
}

export interface CommandGroupView extends ShortcutGroupBase {
  readonly kind: "commands"
  readonly rows: readonly VisibleCommandRow[]
  readonly activeKeyLabels: readonly string[]
  readonly emptyText?: string
}

export interface FixedKeysGroupView extends ShortcutGroupBase {
  readonly kind: "fixed"
  readonly rows: readonly FixedKeyRow[]
}

export type ShortcutGroupView = CommandGroupView | FixedKeysGroupView

interface ShortcutGroupsProps {
  readonly groups: readonly ShortcutGroupView[]
  readonly openGroups: string[]
  readonly onOpenGroupsChange: (openGroups: string[]) => void
  readonly firstTriggerRef: Ref<HTMLButtonElement>
  readonly platform: Platform
  readonly renderCommandRow: (row: VisibleCommandRow) => ReactNode
}

export function ShortcutGroups({
  groups,
  openGroups,
  onOpenGroupsChange,
  firstTriggerRef,
  platform,
  renderCommandRow,
}: ShortcutGroupsProps) {
  return (
    <Accordion type="multiple" value={openGroups} onValueChange={onOpenGroupsChange}>
      {groups.map((group, index) => (
        <AccordionItem key={group.id} value={group.id}>
          <AccordionTrigger
            ref={index === 0 ? firstTriggerRef : undefined}
            className="items-center py-3.5 hover:no-underline"
          >
            <GroupHeader
              title={group.title}
              count={group.count}
              matchCount={group.matchCount}
              description={group.description}
              isOpen={openGroups.includes(group.id)}
              activeKeyLabels={group.kind === "commands" ? group.activeKeyLabels : undefined}
            />
          </AccordionTrigger>
          <AccordionContent className="pb-3">
            {group.kind === "commands"
              ? <CommandGroupBody group={group} renderCommandRow={renderCommandRow} />
              : <FixedKeysList group={group} platform={platform} />}
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}

function CommandGroupBody({
  group,
  renderCommandRow,
}: {
  readonly group: CommandGroupView
  readonly renderCommandRow: (row: VisibleCommandRow) => ReactNode
}) {
  if (group.rows.length === 0 && group.emptyText !== undefined) {
    return (
      <p className="border-t border-border/50 pt-3 pl-3 text-xs text-muted-foreground sm:pl-4">
        {group.emptyText}
      </p>
    )
  }
  return (
    <ul aria-label={group.title} className="divide-y divide-border/50 border-t border-border/50 pl-3 sm:pl-4">
      {group.rows.map(renderCommandRow)}
    </ul>
  )
}

function FixedKeysList({ group, platform }: { readonly group: FixedKeysGroupView; readonly platform: Platform }) {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
  return (
    <ul aria-label={group.title} className="divide-y divide-border/50 border-t border-border/50 pl-3 sm:pl-4">
      {group.rows.map((row) => (
        <li key={row.id} className="py-2.5 last:pb-0">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2 max-sm:min-h-9">
            <div className="flex min-w-28 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-sm text-foreground">{t(row.actionKey)}</span>
              <span className="text-xs text-muted-foreground max-sm:hidden">
                {row.place === "everywhere"
                  ? t("shortcuts.places.everywhere")
                  : t("shortcuts.places.torrentList")}
              </span>
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {row.keys.map((entry) => (
                <kbd
                  key={entry.id}
                  className="inline-flex h-6 min-w-6 items-center justify-center rounded border bg-transparent px-1.5 font-sans text-xs font-medium text-muted-foreground"
                >
                  {formatShortcutLabel(entry.press, platform, tCommon)}
                </kbd>
              ))}
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
