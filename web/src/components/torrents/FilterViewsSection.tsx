/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useCreateFilterView,
  useDeleteFilterView,
  useFilterViews,
  useUpdateFilterView
} from "@/hooks/useFilterViews"
import { filterViewsEqual, toViewFilters } from "@/lib/filter-views"
import { cn } from "@/lib/utils"
import type { FilterView, TorrentFilters } from "@/types"
import { Bookmark, MoreVertical, Pencil, Plus, Save, Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface FilterViewsSectionProps {
  selectedFilters: TorrentFilters
  onApply: (filters: TorrentFilters) => void
  hasActiveFilters: boolean
  accordionItemClassName?: string
  triggerClassName: string
  contentClassName: string
  itemClassName: string
}

export function FilterViewsSection({
  selectedFilters,
  onApply,
  hasActiveFilters,
  accordionItemClassName = "border rounded-lg",
  triggerClassName,
  contentClassName,
  itemClassName,
}: FilterViewsSectionProps) {
  const { t } = useTranslation("torrents")
  const { data: views, isLoading: viewsLoading } = useFilterViews()
  const createView = useCreateFilterView()
  const updateView = useUpdateFilterView()
  const deleteView = useDeleteFilterView()

  const [nameDialogOpen, setNameDialogOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<FilterView | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FilterView | null>(null)
  const [nameDraft, setNameDraft] = useState("")

  const openSaveDialog = () => {
    setRenameTarget(null)
    setNameDraft("")
    setNameDialogOpen(true)
  }

  const openRenameDialog = (view: FilterView) => {
    setRenameTarget(view)
    setNameDraft(view.name)
    setNameDialogOpen(true)
  }

  const updateViewFilters = (view: FilterView) => {
    const replaced = view.filters
    updateView.mutate({
      id: view.id,
      data: { name: view.name, filters: toViewFilters(selectedFilters) },
    }, {
      onSuccess: () => {
        toast.success(t("filterSidebar.views.toasts.updated", { name: view.name }), {
          action: {
            label: t("filterSidebar.views.undo"),
            onClick: () => updateView.mutate({ id: view.id, data: { name: view.name, filters: replaced } }),
          },
        })
      },
    })
  }

  const submitName = () => {
    const name = nameDraft.trim()
    if (!name) return

    setNameDialogOpen(false)
    if (renameTarget) {
      updateView.mutate({
        id: renameTarget.id,
        data: { name, filters: renameTarget.filters },
      })
    } else {
      createView.mutate({ name, filters: toViewFilters(selectedFilters) })
    }
  }

  const activeView = views?.find(view => filterViewsEqual(selectedFilters, view.filters))

  return (
    <>
      <AccordionItem value="views" className={accordionItemClassName}>
        <AccordionTrigger className={cn(triggerClassName, "hover:no-underline")}>
          <div className="flex min-w-0 items-center gap-2">
            <Bookmark className="h-4 w-4" />
            <span className="text-sm font-medium">{t("filterSidebar.views.title")}</span>
            {activeView && <span className="min-w-0 truncate text-xs text-muted-foreground">· {activeView.name}</span>}
          </div>
        </AccordionTrigger>
        <AccordionContent className={contentClassName}>
          <div className="flex flex-col">
            {viewsLoading && (
              <div className={cn("space-y-2", itemClassName)}>
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-3.5 w-20" />
              </div>
            )}
            {views?.length === 0 && (
              <p className={cn("text-xs text-muted-foreground", itemClassName)}>
                {t("filterSidebar.views.empty")}
              </p>
            )}

            {views?.map(view => {
              const isActive = filterViewsEqual(selectedFilters, view.filters)
              return (
                <div
                  key={view.id}
                  className={cn("flex items-center rounded transition-colors", isActive ? "bg-muted" : "hover:bg-muted/50")}
                >
                  <button
                    type="button"
                    onClick={() => onApply(toViewFilters(view.filters))}
                    className={cn("flex-1 min-w-0 truncate text-left text-sm", itemClassName, isActive && "font-medium")}
                  >
                    {view.name}
                  </button>
                  {view.id > 0 && <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="shrink-0 px-1 text-muted-foreground hover:text-foreground"
                        aria-label={t("filterSidebar.views.actions")}
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={!hasActiveFilters} onSelect={() => updateViewFilters(view)}>
                        <Save className="h-4 w-4" />
                        {t("filterSidebar.views.updateFilters")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openRenameDialog(view)}>
                        <Pencil className="h-4 w-4" />
                        {t("filterSidebar.views.rename")}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleteTarget(view)}>
                        <Trash2 className="h-4 w-4" />
                        {t("filterSidebar.views.delete")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>}
                </div>
              )
            })}

            <button
              type="button"
              disabled={!hasActiveFilters}
              onClick={openSaveDialog}
              className={cn(
                "mt-1 flex items-center gap-1.5 self-start rounded text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
                itemClassName
              )}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("filterSidebar.views.saveCurrent")}
            </button>
          </div>
        </AccordionContent>
      </AccordionItem>

      <ResponsiveDialog
        kind="quick"
        size="sm"
        open={nameDialogOpen}
        onOpenChange={setNameDialogOpen}
        title={renameTarget ? t("filterSidebar.views.renameTitle") : t("filterSidebar.views.saveTitle")}
        description={renameTarget ? t("filterSidebar.views.renameDescription") : t("filterSidebar.views.saveDescription")}
        footer={
          <DialogActions>
            <Button type="button" variant="outline" onClick={() => setNameDialogOpen(false)}>
              {t("filterSidebar.views.cancel")}
            </Button>
            <Button type="button" onClick={submitName} disabled={!nameDraft.trim()}>
              {t("filterSidebar.views.saveTitle")}
            </Button>
          </DialogActions>
        }
      >
        <div className="space-y-2">
          <Label htmlFor="filterViewName">{t("filterSidebar.views.nameLabel")}</Label>
          <Input
            id="filterViewName"
            value={nameDraft}
            maxLength={100}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder={t("filterSidebar.views.namePlaceholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                submitName()
              }
            }}
          />
        </div>
      </ResponsiveDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t("filterSidebar.views.deleteTitle")}
        description={t("filterSidebar.views.deleteDescription", { name: deleteTarget?.name ?? "" })}
        cancelLabel={t("filterSidebar.views.cancel")}
        confirmLabel={t("filterSidebar.views.deleteTitle")}
        onConfirm={() => (deleteTarget ? deleteView.mutateAsync(deleteTarget.id) : undefined)}
      />
    </>
  )
}
