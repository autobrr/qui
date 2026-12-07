/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from "@/components/ui/context-menu"
import { useIncognito } from "@/lib/incognito"
import { Edit, FolderPlus, Trash2 } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import {
  CreateCategoryDialog,
  CreateTagDialog,
  DeleteCategoryDialog,
  DeleteEmptyCategoriesDialog,
  DeleteTagDialog,
  DeleteUnusedTagsDialog,
  EditCategoryDialog
} from "../TagCategoryManagement"
import { EditTrackerDialog } from "../TorrentDialogs"
import type { FilterItemDialogsProps, FilterItemManagement } from "./useFilterItemManagement"

interface CategoryItemContextMenuProps {
  management: FilterItemManagement
  name: string
  allowSubcategories: boolean
  isSynthetic: boolean
  children: ReactNode
}

export function CategoryItemContextMenu({
  management,
  name,
  allowSubcategories,
  isSynthetic,
  children,
}: CategoryItemContextMenuProps) {
  const { t } = useTranslation("torrents")
  const { isReadOnly, hasEmptyCategories } = management
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {allowSubcategories && (
          <>
            <ContextMenuItem
              disabled={isReadOnly}
              onClick={() => management.openCreateSubcategory(name)}
            >
              <FolderPlus className="mr-2 h-4 w-4" />
              {t("filterSidebar.createSubcategory")}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem
          disabled={isSynthetic || isReadOnly}
          onClick={() => {
            if (isSynthetic || isReadOnly) return
            management.openEditCategoryByName(name)
          }}
        >
          <Edit className="mr-2 h-4 w-4" />
          {t("filterSidebar.editCategory")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={isSynthetic || isReadOnly}
          onClick={() => {
            if (isSynthetic || isReadOnly) return
            management.openDeleteCategory(name)
          }}
          className="text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" />
          {t("filterSidebar.deleteCategory")}
        </ContextMenuItem>
        <ContextMenuItem
          onClick={management.openRemoveEmptyCategories}
          disabled={isReadOnly || !hasEmptyCategories}
          className="text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" />
          {t("filterSidebar.removeEmptyCategories")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

interface TagItemContextMenuProps {
  management: FilterItemManagement
  tag: string
  children: ReactNode
}

export function TagItemContextMenu({
  management,
  tag,
  children,
}: TagItemContextMenuProps) {
  const { t } = useTranslation("torrents")
  const { isReadOnly } = management
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem
          onClick={() => management.openDeleteTag(tag)}
          disabled={isReadOnly}
          className="text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" />
          {t("filterSidebar.deleteTag")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={management.openDeleteUnusedTags}
          disabled={isReadOnly}
          className="text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" />
          {t("filterSidebar.deleteUnusedTags")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

interface TrackerItemContextMenuProps {
  management: FilterItemManagement
  domains: readonly string[]
  children: ReactNode
}

export function TrackerItemContextMenu({
  management,
  domains,
  children,
}: TrackerItemContextMenuProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { supportsTrackerEditing } = management
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {domains.length === 1 ? (
          <ContextMenuItem
            disabled={!supportsTrackerEditing}
            onClick={() => management.openTrackerEditor(domains[0])}
          >
            <Edit className="mr-2 h-4 w-4" />
            {t("filterSidebar.editTracker")}
          </ContextMenuItem>
        ) : (
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={!supportsTrackerEditing}>
              <Edit className="mr-2 h-4 w-4" />
              {t("filterSidebar.editTracker")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {domains.map((domain) => (
                <ContextMenuItem
                  key={domain}
                  onClick={() => management.openTrackerEditor(domain)}
                >
                  {incognito.tracker(domain)}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

export function FilterItemDialogs({
  instanceId,
  isReadOnly,
  supportsTrackerEditing,
  categories,
  tags,
  torrentCounts,
  showCreateTagDialog,
  setShowCreateTagDialog,
  showDeleteTagDialog,
  setShowDeleteTagDialog,
  tagToDelete,
  showDeleteUnusedTagsDialog,
  setShowDeleteUnusedTagsDialog,
  showCreateCategoryDialog,
  setShowCreateCategoryDialog,
  parentCategoryForNew,
  clearParentCategoryForNew,
  categoryToEdit,
  showEditCategoryDialog,
  setShowEditCategoryDialog,
  categoryToDelete,
  showDeleteCategoryDialog,
  setShowDeleteCategoryDialog,
  showDeleteEmptyCategoriesDialog,
  setShowDeleteEmptyCategoriesDialog,
  showEditTrackerDialog,
  onEditTrackerOpenChange,
  trackerToEdit,
  trackerFullURLs,
  trackerURLScan,
  onConfirmEditTracker,
  isEditingTracker,
  onConvertHttpToHttps,
  convertProgress,
}: FilterItemDialogsProps) {
  return (
    <>
      <CreateTagDialog
        open={!isReadOnly && showCreateTagDialog}
        onOpenChange={setShowCreateTagDialog}
        instanceId={instanceId}
      />

      <DeleteTagDialog
        open={!isReadOnly && showDeleteTagDialog}
        onOpenChange={setShowDeleteTagDialog}
        instanceId={instanceId}
        tag={tagToDelete}
      />

      <CreateCategoryDialog
        open={!isReadOnly && showCreateCategoryDialog}
        onOpenChange={(open) => {
          setShowCreateCategoryDialog(open)
          if (!open) {
            clearParentCategoryForNew()
          }
        }}
        instanceId={instanceId}
        parent={parentCategoryForNew}
      />

      {categoryToEdit && (
        <EditCategoryDialog
          open={!isReadOnly && showEditCategoryDialog}
          onOpenChange={setShowEditCategoryDialog}
          instanceId={instanceId}
          category={categoryToEdit}
        />
      )}

      <DeleteCategoryDialog
        open={!isReadOnly && showDeleteCategoryDialog}
        onOpenChange={setShowDeleteCategoryDialog}
        instanceId={instanceId}
        categoryName={categoryToDelete}
      />

      <DeleteEmptyCategoriesDialog
        open={!isReadOnly && showDeleteEmptyCategoriesDialog}
        onOpenChange={setShowDeleteEmptyCategoriesDialog}
        instanceId={instanceId}
        categories={categories}
        torrentCounts={torrentCounts}
      />

      <DeleteUnusedTagsDialog
        open={!isReadOnly && showDeleteUnusedTagsDialog}
        onOpenChange={setShowDeleteUnusedTagsDialog}
        instanceId={instanceId}
        tags={tags}
        torrentCounts={torrentCounts}
      />

      <EditTrackerDialog
        open={supportsTrackerEditing && showEditTrackerDialog}
        onOpenChange={onEditTrackerOpenChange}
        instanceId={instanceId}
        tracker={trackerToEdit}
        trackerURLs={trackerFullURLs}
        loadingURLs={trackerURLScan !== null}
        scanProgress={trackerURLScan?.total ? trackerURLScan : undefined}
        torrentCount={torrentCounts?.[`tracker:${trackerToEdit}`]}
        selectedHashes={[]}
        onConfirm={onConfirmEditTracker}
        isPending={isEditingTracker}
        onConvertHttpToHttps={onConvertHttpToHttps}
        isConverting={convertProgress !== null}
        convertProgress={convertProgress ?? undefined}
      />
    </>
  )
}
