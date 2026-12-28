/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { DialogActions } from "@/components/kit/DialogActions"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { Category } from "@/types"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { useMetadataEdit, withCategory, withoutCategories, withoutTags, withTags } from "./metadata-edits"

interface CreateTagDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
}

export function CreateTagDialog({ open, onOpenChange, instanceId }: CreateTagDialogProps) {
  const { t } = useTranslation("torrents")
  const [newTag, setNewTag] = useState("")
  const { mutate: createTags } = useMetadataEdit({
    instanceId,
    send: (tags: string[]) => api.createTags(instanceId, tags),
    patch: withTags,
    succeeded: () => t("tagCategoryManagement.createTag.toast.success"),
    failed: t("tagCategoryManagement.createTag.toast.error"),
  })

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setNewTag("")
    onOpenChange(nextOpen)
  }

  const handleCreate = () => {
    if (!newTag.trim()) return
    createTags([newTag.trim()])
    handleOpenChange(false)
  }

  return (
    <ResponsiveDialog
      kind="quick"
      size="sm"
      open={open}
      onOpenChange={handleOpenChange}
      title={t("tagCategoryManagement.createTag.title")}
      description={t("tagCategoryManagement.createTag.description")}
      footer={
        <DialogActions>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            {t("tagCategoryManagement.createTag.cancel")}
          </Button>
          <Button type="button" onClick={handleCreate} disabled={!newTag.trim()}>
            {t("tagCategoryManagement.createTag.create")}
          </Button>
        </DialogActions>
      }
    >
      <div className="space-y-2">
        <Label htmlFor="newTag">{t("tagCategoryManagement.createTag.tagName")}</Label>
        <Input
          id="newTag"
          value={newTag}
          onChange={(e) => setNewTag(e.target.value)}
          placeholder={t("tagCategoryManagement.createTag.placeholder")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleCreate()
            }
          }}
        />
      </div>
    </ResponsiveDialog>
  )
}

interface DeleteTagDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  tag: string
}

export function DeleteTagDialog({ open, onOpenChange, instanceId, tag }: DeleteTagDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { mutateAsync: deleteTags } = useMetadataEdit({
    instanceId,
    send: (tags: string[]) => api.deleteTags(instanceId, tags),
    patch: withoutTags,
    succeeded: () => t("tagCategoryManagement.deleteTag.toast.success"),
    failed: t("tagCategoryManagement.deleteTag.toast.error"),
  })

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("tagCategoryManagement.deleteTag.title")}
      description={t("tagCategoryManagement.deleteTag.description", { tag: incognito.tag(tag) })}
      cancelLabel={t("tagCategoryManagement.deleteTag.cancel")}
      confirmLabel={t("tagCategoryManagement.deleteTag.delete")}
      onConfirm={() => deleteTags([tag])}
    />
  )
}

interface CreateCategoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  parent?: string
}

export function CreateCategoryDialog({ open, onOpenChange, instanceId, parent }: CreateCategoryDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const hiddenParent = parent && incognito.on ? `${parent}/` : ""
  const [name, setName] = useState("")
  const [savePath, setSavePath] = useState("")
  const [filledFor, setFilledFor] = useState<string | null>(null)
  const formFor = open ? `${incognito.on}:${parent ?? ""}` : null
  if (formFor !== filledFor) {
    setFilledFor(formFor)
    if (formFor !== null) {
      setName(parent && !incognito.on ? `${parent}/` : "")
      setSavePath("")
    }
  }

  const { mutate: createCategory } = useMetadataEdit({
    instanceId,
    send: (category: Category) => api.createCategory(instanceId, category.name, category.savePath || undefined),
    patch: withCategory,
    succeeded: () => t("tagCategoryManagement.createCategory.toast.success"),
    failed: t("tagCategoryManagement.createCategory.toast.error"),
  })

  const handleCreate = () => {
    if (!name.trim()) return
    createCategory({ name: hiddenParent + name.trim(), savePath: savePath.trim() })
    onOpenChange(false)
  }

  return (
    <ResponsiveDialog
      kind="form"
      size="sm"
      open={open}
      onOpenChange={onOpenChange}
      title={parent ? t("tagCategoryManagement.createCategory.createSubcategoryTitle") : t("tagCategoryManagement.createCategory.title")}
      description={parent ? t("tagCategoryManagement.createCategory.subcategoryDescription", { parent: incognito.category(parent) }) : t("tagCategoryManagement.createCategory.description")}
      footer={
        <DialogActions>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("tagCategoryManagement.createCategory.cancel")}
          </Button>
          <Button type="button" onClick={handleCreate} disabled={!name.trim()}>
            {t("tagCategoryManagement.createCategory.create")}
          </Button>
        </DialogActions>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="categoryName">{parent ? t("tagCategoryManagement.createCategory.subcategoryName") : t("tagCategoryManagement.createCategory.categoryName")}</Label>
          <Input
            id="categoryName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("tagCategoryManagement.createCategory.placeholder")}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="savePath">{t("tagCategoryManagement.createCategory.savePath")}</Label>
          <Input
            id="savePath"
            value={savePath}
            onChange={(e) => setSavePath(e.target.value)}
            placeholder={t("tagCategoryManagement.createCategory.savePathPlaceholder")}
          />
        </div>
      </div>
    </ResponsiveDialog>
  )
}

interface EditCategoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  category: Category
}

export function EditCategoryDialog({ open, onOpenChange, instanceId, category }: EditCategoryDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [draft, setDraft] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    setDraft(null)
  }
  const seeded: string = incognito.on ? "" : category.savePath
  const savePath = draft ?? seeded
  const unchanged = draft === null || draft.trim() === category.savePath

  const { mutate: editCategory } = useMetadataEdit({
    instanceId,
    send: (edited: Category) => api.editCategory(instanceId, edited.name, edited.savePath),
    patch: withCategory,
    succeeded: () => t("tagCategoryManagement.editCategory.toast.success"),
    failed: t("tagCategoryManagement.editCategory.toast.error"),
  })

  const handleSave = () => {
    if (unchanged) return
    editCategory({ name: category.name, savePath: savePath.trim() })
    onOpenChange(false)
  }

  return (
    <ResponsiveDialog
      kind="quick"
      size="sm"
      open={open}
      onOpenChange={onOpenChange}
      title={t("tagCategoryManagement.editCategory.title", { name: incognito.category(category.name) })}
      description={t("tagCategoryManagement.editCategory.description")}
      footer={
        <DialogActions>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("tagCategoryManagement.editCategory.cancel")}
          </Button>
          <Button type="button" onClick={handleSave} disabled={unchanged}>
            {t("tagCategoryManagement.editCategory.save")}
          </Button>
        </DialogActions>
      }
    >
      <div className="space-y-2">
        <Label htmlFor="editSavePath">{t("tagCategoryManagement.editCategory.savePath")}</Label>
        <Input
          id="editSavePath"
          value={savePath}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={incognito.on && category.savePath ? incognito.savePath(category.savePath) : t("tagCategoryManagement.editCategory.placeholder")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleSave()
            }
          }}
        />
      </div>
    </ResponsiveDialog>
  )
}

interface DeleteCategoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  categoryName: string
}

export function DeleteCategoryDialog({ open, onOpenChange, instanceId, categoryName }: DeleteCategoryDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const { mutateAsync: removeCategories } = useMetadataEdit({
    instanceId,
    send: (names: string[]) => api.removeCategories(instanceId, names),
    patch: withoutCategories,
    succeeded: () => t("tagCategoryManagement.deleteCategory.toast.success"),
    failed: t("tagCategoryManagement.deleteCategory.toast.error"),
  })

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("tagCategoryManagement.deleteCategory.title")}
      description={t("tagCategoryManagement.deleteCategory.description", { name: incognito.category(categoryName) })}
      cancelLabel={t("tagCategoryManagement.deleteCategory.cancel")}
      confirmLabel={t("tagCategoryManagement.deleteCategory.delete")}
      onConfirm={() => removeCategories([categoryName])}
    />
  )
}

function EmptyCleanupDialog({
  open,
  onOpenChange,
  title,
  description,
  cancelLabel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  cancelLabel: string
}) {
  return (
    <ResponsiveDialog
      kind="quick"
      size="sm"
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      footer={
        <DialogActions>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
        </DialogActions>
      }
    />
  )
}

interface DeleteEmptyCategoriesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  categories: Record<string, Category>
  torrentCounts?: Record<string, number>
}

export function DeleteEmptyCategoriesDialog({
  open,
  onOpenChange,
  instanceId,
  categories,
  torrentCounts = {},
}: DeleteEmptyCategoriesDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()

  const [pendingCategories, setPendingCategories] = useState<string[] | null>(null)
  const emptyCategories = Object.keys(categories).filter(categoryName => {
    const count = torrentCounts[`category:${categoryName}`] || 0
    return count === 0
  })
  const shownCategories = pendingCategories ?? emptyCategories

  const { mutateAsync: removeCategories } = useMetadataEdit({
    instanceId,
    send: (names: string[]) => api.removeCategories(instanceId, names),
    patch: withoutCategories,
    succeeded: (names) => t("tagCategoryManagement.deleteEmptyCategories.toast.success", { count: names.length }),
    failed: t("tagCategoryManagement.deleteEmptyCategories.toast.error"),
  })

  if (shownCategories.length === 0) {
    return (
      <EmptyCleanupDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("tagCategoryManagement.deleteEmptyCategories.title")}
        description={t("tagCategoryManagement.deleteEmptyCategories.noEmpty")}
        cancelLabel={t("tagCategoryManagement.deleteEmptyCategories.cancel")}
      />
    )
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("tagCategoryManagement.deleteEmptyCategories.title")}
      description={t("tagCategoryManagement.deleteEmptyCategories.confirm", { count: shownCategories.length })}
      cancelLabel={t("tagCategoryManagement.deleteEmptyCategories.cancel")}
      confirmLabel={t("tagCategoryManagement.deleteEmptyCategories.remove", { count: shownCategories.length })}
      onConfirm={async () => {
        const targets = shownCategories
        setPendingCategories(targets)
        try {
          await removeCategories(targets)
        } finally {
          setPendingCategories(null)
        }
      }}
    >
      <div className="max-h-40 overflow-y-auto text-sm space-y-1">
        {shownCategories.map(categoryName => (
          <div key={categoryName} className="text-muted-foreground">
            • {incognito.category(categoryName)}
          </div>
        ))}
      </div>
    </ConfirmDialog>
  )
}

interface DeleteUnusedTagsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  tags: string[]
  torrentCounts?: Record<string, number>
}

export function DeleteUnusedTagsDialog({
  open,
  onOpenChange,
  instanceId,
  tags,
  torrentCounts = {},
}: DeleteUnusedTagsDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()

  const [pendingTags, setPendingTags] = useState<string[] | null>(null)
  const unusedTags = tags.filter(tag => {
    const count = torrentCounts[`tag:${tag}`] || 0
    return count === 0
  })
  const shownTags = pendingTags ?? unusedTags

  const { mutateAsync: deleteTags } = useMetadataEdit({
    instanceId,
    send: (tags: string[]) => api.deleteTags(instanceId, tags),
    patch: withoutTags,
    succeeded: (tags) => t("tagCategoryManagement.deleteUnusedTags.toast.success", { count: tags.length }),
    failed: t("tagCategoryManagement.deleteUnusedTags.toast.error"),
  })

  if (shownTags.length === 0) {
    return (
      <EmptyCleanupDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("tagCategoryManagement.deleteUnusedTags.title")}
        description={t("tagCategoryManagement.deleteUnusedTags.noUnused")}
        cancelLabel={t("tagCategoryManagement.deleteUnusedTags.cancel")}
      />
    )
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("tagCategoryManagement.deleteUnusedTags.title")}
      description={t("tagCategoryManagement.deleteUnusedTags.confirm", { count: shownTags.length })}
      cancelLabel={t("tagCategoryManagement.deleteUnusedTags.cancel")}
      confirmLabel={t("tagCategoryManagement.deleteUnusedTags.delete", { count: shownTags.length })}
      onConfirm={async () => {
        const targets = shownTags
        setPendingTags(targets)
        try {
          await deleteTags(targets)
        } finally {
          setPendingTags(null)
        }
      }}
    >
      <div className="max-h-40 overflow-y-auto text-sm space-y-1">
        {shownTags.map(tag => (
          <div key={tag} className="text-muted-foreground">
            • {incognito.tag(tag)}
          </div>
        ))}
      </div>
    </ConfirmDialog>
  )
}
