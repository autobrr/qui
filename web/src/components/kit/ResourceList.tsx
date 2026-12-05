/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers"
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ChevronDown, ChevronRight, GripVertical, Loader2, MoreHorizontal, Pencil, type LucideIcon } from "lucide-react"
import { Fragment, isValidElement, useId, useState, type CSSProperties, type ReactElement, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { EmptyTile, type EmptyTileProps } from "@/components/kit/EmptyTile"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { closestLeadingEdge, verticalListKeyboardCoordinates } from "@/lib/vertical-sort"
import { cn } from "@/lib/utils"

export type ResourceTone = "ok" | "warn" | "error" | "off"

export interface ResourceAction {
  label: string
  icon: LucideIcon
  onSelect: () => void | Promise<unknown>
  destructive?: boolean
  disabled?: boolean
  disabledReason?: string
  pending?: boolean
  confirm?: { title: string; description: ReactNode; confirmLabel: string }
}

export interface ResourceRow {
  title: string
  meta?: readonly ReactNode[]
  icon?: LucideIcon | ReactElement
  status?: { tone: ResourceTone; label: string }
  enabled?: { checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean; pending?: boolean }
  select?: { checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean }
  onOpen?: () => void
  actions?: readonly ResourceAction[]
  detail?: ReactNode
  expand?: ReactNode
  pending?: boolean
}

type RowKey = string | number

interface Confirming {
  key: RowKey
  action: ResourceAction
}

interface ResourceListSortable<T> {
  handleLabel: string
  disabled: boolean
  onMove: (items: T[]) => void
}

interface ResourceListProps<T> {
  label: string
  items: readonly T[]
  itemKey: (item: T) => RowKey
  row: (item: T) => ResourceRow
  group?: (item: T) => string
  sortable?: ResourceListSortable<T>
  empty: EmptyTileProps
}

interface RowHandle {
  label: string
  disabled: boolean
}

const INLINE_ACTIONS = 3

const SORT_MODIFIERS = [restrictToVerticalAxis, restrictToParentElement]

const TONE_DOT: Record<ResourceTone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  error: "bg-destructive",
  off: "bg-muted-foreground/50",
}

export function ResourceList<T>({ label, items, itemKey, row, group, sortable, empty }: ResourceListProps<T>) {
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [shownConfirm, setShownConfirm] = useState<Confirming | null>(null)
  const [running, setRunning] = useState<ReadonlyMap<RowKey, string>>(new Map())

  const run = (key: RowKey, action: ResourceAction) => {
    if (action.confirm) {
      setConfirming({ key, action })
      setShownConfirm({ key, action })
    } else {
      void action.onSelect()
    }
  }

  const confirmed = ({ key, action }: Confirming) => {
    const result = action.onSelect()
    if (!(result instanceof Promise)) return
    setRunning((current) => new Map(current).set(key, action.label))
    return result.finally(() => setRunning((current) => {
      const next = new Map(current)
      next.delete(key)
      return next
    }))
  }

  if (items.length === 0) return <EmptyTile {...empty} />

  const rows = items.map((item) => ({ key: itemKey(item), row: row(item), heading: group?.(item) ?? "" }))
  const selectable = rows.some((entry) => entry.row.select)
  const handle = sortable && !group && items.length > 1 ? { label: sortable.handleLabel, disabled: sortable.disabled } : undefined
  const list = (name: string, entries: typeof rows) => (
    <ul aria-label={name} className="flex flex-col gap-1.5">
      {entries.map((entry) => (
        handle ? (
          <SortableResourceListRow
            key={entry.key}
            rowKey={entry.key}
            handle={handle}
            row={entry.row}
            selectable={selectable}
            runningAction={running.get(entry.key)}
            onRun={(action) => run(entry.key, action)}
          />
        ) : (
          <ResourceListRow
            key={entry.key}
            row={entry.row}
            selectable={selectable}
            runningAction={running.get(entry.key)}
            onRun={(action) => run(entry.key, action)}
          />
        )
      ))}
    </ul>
  )
  const moveItems = ({ active, over }: DragEndEvent) => {
    if (!sortable || !over || active.id === over.id) return
    const keys = rows.map((entry) => entry.key)
    const from = keys.indexOf(active.id)
    const to = keys.indexOf(over.id)
    if (from === -1 || to === -1) return
    sortable.onMove(arrayMove([...items], from, to))
  }

  return (
    <>
      {group ? (
        <div role="group" aria-label={label} className="space-y-4">
          {[...new Set(rows.map((entry) => entry.heading))].map((heading) => (
            <div key={heading} className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{heading}</h3>
              {list(heading, rows.filter((entry) => entry.heading === heading))}
            </div>
          ))}
        </div>
      ) : handle ? (
        <SortableRows keys={rows.map((entry) => entry.key)} onDragEnd={moveItems}>{list(label, rows)}</SortableRows>
      ) : list(label, rows)}
      {shownConfirm?.action.confirm && (
        <ConfirmDialog
          open={confirming !== null}
          onOpenChange={(open) => !open && setConfirming(null)}
          title={shownConfirm.action.confirm.title}
          description={shownConfirm.action.confirm.description}
          confirmLabel={shownConfirm.action.confirm.confirmLabel}
          onConfirm={() => confirmed(shownConfirm)}
          closeAtOnce
        />
      )}
    </>
  )
}

function SortableRows({ keys, onDragEnd, children }: { keys: RowKey[]; onDragEnd: (event: DragEndEvent) => void; children: ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: verticalListKeyboardCoordinates })
  )
  return (
    <div>
      <DndContext sensors={sensors} collisionDetection={closestLeadingEdge} modifiers={SORT_MODIFIERS} onDragEnd={onDragEnd}>
        <SortableContext items={keys} strategy={verticalListSortingStrategy}>{children}</SortableContext>
      </DndContext>
    </div>
  )
}

interface ResourceListRowProps {
  row: ResourceRow
  selectable: boolean
  runningAction: string | undefined
  onRun: (action: ResourceAction) => void
  sortable?: ReturnType<typeof useSortable> & { handle: RowHandle }
}

function SortableResourceListRow({ rowKey, handle, ...props }: Omit<ResourceListRowProps, "sortable"> & { rowKey: RowKey; handle: RowHandle }) {
  const sortable = useSortable({ id: rowKey, disabled: handle.disabled })
  return <ResourceListRow {...props} sortable={{ ...sortable, handle }} />
}

function ResourceListRow({ row, selectable, runningAction, onRun, sortable }: ResourceListRowProps) {
  const { t } = useTranslation("common")
  const lifted: CSSProperties | undefined = sortable && { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }
  const titleId = useId()
  const expandId = useId()
  const [expanded, setExpanded] = useState(false)
  const off = row.enabled?.checked === false
  const busy = row.pending === true || runningAction !== undefined
  const actionPending = (action: ResourceAction) => action.pending === true || action.label === runningAction
  const actionDisabled = (action: ResourceAction) => action.disabled === true || busy
  const disabledReason = (action: ResourceAction) => action.disabled === true ? action.disabledReason : undefined
  const open: ResourceAction | null = row.onOpen
    ? { label: t("kit.edit"), icon: Pencil, onSelect: row.onOpen }
    : null
  const actions: ResourceAction[] = [...(open ? [open] : []), ...(row.actions ?? [])]
  const menu = [...actions.filter((action) => !action.destructive), ...actions.filter((action) => action.destructive)]
    .map((action) => ({ action, inline: actions.indexOf(action) < INLINE_ACTIONS }))
  const firstDestructive = menu.findIndex((entry) => entry.action.destructive)
  const wideMenuSplits = menu.some((entry) => !entry.inline && !entry.action.destructive) && menu.some((entry) => !entry.inline && entry.action.destructive)
  const phoneButton = actions.length === 1 ? actions[0] : null
  const facts: ReactNode[] = [
    ...(row.status ? [<StatusLabel key="status" {...row.status} />] : []),
    ...(row.meta ?? []),
  ]

  const body = (
    <>
      <RowIcon icon={row.icon} off={off} />
      <span className="min-w-0 flex-1">
        <TruncatedText id={titleId} wrap openOnTap={false} className={cn("block text-sm font-medium [overflow-wrap:anywhere] pointer-fine:truncate", off && "text-muted-foreground")}>
          {row.title}
        </TruncatedText>
        {facts.length > 0 && (
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground sm:flex-nowrap">
            {facts.map((fact, index) => (
              <span key={index} className="flex min-w-0 max-w-full items-baseline gap-1.5">
                <span className="min-w-0 [overflow-wrap:anywhere] sm:truncate">{fact}</span>
                {index < facts.length - 1 && <span aria-hidden="true" className="shrink-0">·</span>}
              </span>
            ))}
          </span>
        )}
      </span>
      {row.expand && <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />}
    </>
  )
  const bodyClass = "flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-lg px-3 py-2 text-left"

  return (
    <li ref={sortable?.setNodeRef} style={lifted} aria-labelledby={titleId} aria-busy={busy || undefined} className={cn("flex items-center gap-2 rounded-lg", sortable?.isDragging && "relative z-10 opacity-70 shadow-md")}>
      {selectable && (
        <span className="grid w-6 shrink-0 place-items-center">
          {row.select && (
            <Checkbox
              aria-label={row.title}
              checked={row.select.checked}
              disabled={row.select.disabled || busy}
              onCheckedChange={(checked) => row.select?.onCheckedChange(checked === true)}
              className="relative pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
            />
          )}
        </span>
      )}
      <div className={cn("min-w-0 flex-1 rounded-lg border transition-[background-color,opacity]", row.select?.checked && "bg-primary/5", busy && "opacity-60")}>
        <div className={cn("flex min-h-14 items-center gap-1 pr-1.5", sortable && "pl-1.5")}>
          {sortable && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              ref={sortable.setActivatorNodeRef}
              disabled={sortable.handle.disabled}
              aria-label={sortable.handle.label}
              {...sortable.attributes}
              {...sortable.listeners}
              className={cn("relative size-7 shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing pointer-coarse:after:absolute pointer-coarse:after:-inset-2", sortable.handle.disabled && "cursor-default")}
            >
              <GripVertical />
            </Button>
          )}
          {row.expand ? (
            <button
              type="button"
              disabled={busy}
              aria-expanded={expanded}
              aria-controls={expanded ? expandId : undefined}
              onClick={() => setExpanded(!expanded)}
              className={cn(bodyClass, "outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50")}
            >
              {body}
            </button>
          ) : row.onOpen ? (
            <button
              type="button"
              disabled={busy}
              onClick={row.onOpen}
              className={cn(bodyClass, "outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50")}
            >
              {body}
            </button>
          ) : (
            <div className={bodyClass}>{body}</div>
          )}
          {row.enabled && (
            <Switch
              aria-label={t("kit.enabled")}
              aria-describedby={titleId}
              checked={row.enabled.checked}
              disabled={row.enabled.disabled || busy}
              aria-busy={row.enabled.pending || undefined}
              onCheckedChange={(checked) => !row.enabled?.pending && row.enabled?.onCheckedChange(checked)}
              className="relative mx-1.5 pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
            />
          )}
          {actions.length > 0 && (
            <div className="flex items-center max-sm:hidden">
              {actions.slice(0, INLINE_ACTIONS).map((action) => (
                <ActionTooltip key={action.label} label={action.label} reason={disabledReason(action)}>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={action.label}
                    aria-describedby={titleId}
                    pending={actionPending(action)}
                    disabled={actionDisabled(action)}
                    onClick={() => onRun(action)}
                    className={cn("size-8 text-muted-foreground hover:text-foreground", action.destructive && "hover:text-destructive")}
                  >
                    <action.icon />
                  </Button>
                </ActionTooltip>
              ))}
            </div>
          )}
          {phoneButton && (
            <ActionTooltip reason={disabledReason(phoneButton)} className="sm:hidden">
              <Button
                variant="ghost"
                size="icon"
                aria-label={phoneButton.label}
                aria-describedby={titleId}
                pending={actionPending(phoneButton)}
                disabled={actionDisabled(phoneButton)}
                onClick={() => onRun(phoneButton)}
                className={cn("size-11 text-muted-foreground sm:hidden", phoneButton.destructive && "text-destructive")}
              >
                {phoneButton === open ? <ChevronRight /> : <phoneButton.icon />}
              </Button>
            </ActionTooltip>
          )}
          {actions.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("kit.moreActions")}
                  aria-describedby={titleId}
                  disabled={busy}
                  className={cn("size-8 text-muted-foreground max-sm:size-11", actions.length <= INLINE_ACTIONS && "sm:hidden")}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {menu.map(({ action, inline }, index) => (
                  <Fragment key={action.label}>
                    {index === firstDestructive && index > 0 && <DropdownMenuSeparator className={cn(!wideMenuSplits && "sm:hidden")} />}
                    <DropdownMenuItem
                      variant={action.destructive ? "destructive" : "default"}
                      disabled={actionDisabled(action) || actionPending(action)}
                      onSelect={() => onRun(action)}
                      className={cn("pointer-coarse:py-2.5", inline && "sm:hidden")}
                    >
                      {actionPending(action) ? <Loader2 className="animate-spin" /> : <action.icon />}
                      {disabledReason(action) ? (
                        <span className="flex min-w-0 flex-col">
                          {action.label}
                          <span className="text-xs text-muted-foreground">{disabledReason(action)}</span>
                        </span>
                      ) : action.label}
                    </DropdownMenuItem>
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {row.expand && expanded && <div id={expandId} className="border-t px-3 py-3">{row.expand}</div>}
        {row.detail && <div className="border-t px-3 py-2.5">{row.detail}</div>}
      </div>
    </li>
  )
}

function ActionTooltip({ label, reason, className, children }: { label?: string; reason?: string; className?: string; children: ReactElement }) {
  if (!label && !reason) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {reason ? <span tabIndex={0} className={cn("inline-flex rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}>{children}</span> : children}
      </TooltipTrigger>
      <TooltipContent>
        {label && <span className="block">{label}</span>}
        {reason && <span className="block font-normal">{reason}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

function StatusLabel({ tone, label }: { tone: ResourceTone; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} />
      {label}
    </span>
  )
}

function RowIcon({ icon, off }: { icon: ResourceRow["icon"]; off: boolean }) {
  if (!icon) return null
  const Icon = isValidElement(icon) ? null : icon
  return (
    <span aria-hidden="true" className={cn("grid size-8 shrink-0 place-items-center rounded-md bg-muted text-foreground", off && "opacity-50")}>
      {Icon ? <Icon className="size-4" /> : icon as ReactElement}
    </span>
  )
}
