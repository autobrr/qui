/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { Category } from "@/types"
import { useEffect, useState } from "react"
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
  const createTags = useMetadataEdit({
    instanceId,
    send: (tags: string[]) => api.createTags(instanceId, tags),
    patch: withTags,
    succeeded: () => t("tagCategoryManagement.createTag.toast.success"),
    failed: t("tagCategoryManagement.createTag.toast.error"),
  })

  const handleCreate = () => {
    if (!newTag.trim()) return
    createTags([newTag.trim()])
    setNewTag("")
    onOpenChange(false)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tagCategoryManagement.createTag.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("tagCategoryManagement.createTag.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="py-4 space-y-2">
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
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => setNewTag("")}>{t("tagCategoryManagement.createTag.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleCreate} disabled={!newTag.trim()}>
            {t("tagCategoryManagement.createTag.create")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
  const deleteTags = useMetadataEdit({
    instanceId,
    send: (tags: string[]) => api.deleteTags(instanceId, tags),
    patch: withoutTags,
    succeeded: () => t("tagCategoryManagement.deleteTag.toast.success"),
    failed: t("tagCategoryManagement.deleteTag.toast.error"),
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tagCategoryManagement.deleteTag.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("tagCategoryManagement.deleteTag.description", { tag: incognito.tag(tag) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("tagCategoryManagement.deleteTag.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => deleteTags([tag])} variant="destructive">
            {t("tagCategoryManagement.deleteTag.delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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

  useEffect(() => {
    if (open) {
      if (parent && !incognito.on) {
        setName(parent + "/")
      } else {
        setName("")
      }
      setSavePath("")
    }
  }, [incognito.on, open, parent])

  const createCategory = useMetadataEdit({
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
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{parent ? t("tagCategoryManagement.createCategory.createSubcategoryTitle") : t("tagCategoryManagement.createCategory.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {parent ? t("tagCategoryManagement.createCategory.subcategoryDescription", { parent: incognito.category(parent) }) : t("tagCategoryManagement.createCategory.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="py-4 space-y-4">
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
        <AlertDialogFooter>
          <AlertDialogCancel>{t("tagCategoryManagement.createCategory.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleCreate} disabled={!name.trim()}>
            {t("tagCategoryManagement.createCategory.create")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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

  const editCategory = useMetadataEdit({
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
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tagCategoryManagement.editCategory.title", { name: incognito.category(category.name) })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("tagCategoryManagement.editCategory.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="py-4 space-y-2">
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
        <AlertDialogFooter>
          <AlertDialogCancel>{t("tagCategoryManagement.editCategory.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleSave} disabled={unchanged}>
            {t("tagCategoryManagement.editCategory.save")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
  const removeCategories = useMetadataEdit({
    instanceId,
    send: (names: string[]) => api.removeCategories(instanceId, names),
    patch: withoutCategories,
    succeeded: () => t("tagCategoryManagement.deleteCategory.toast.success"),
    failed: t("tagCategoryManagement.deleteCategory.toast.error"),
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tagCategoryManagement.deleteCategory.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("tagCategoryManagement.deleteCategory.description", { name: incognito.category(categoryName) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("tagCategoryManagement.deleteCategory.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => removeCategories([categoryName])} variant="destructive">
            {t("tagCategoryManagement.deleteCategory.delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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

  const emptyCategories = Object.keys(categories).filter(categoryName => {
    const count = torrentCounts[`category:${categoryName}`] || 0
    return count === 0
  })

  const removeCategories = useMetadataEdit({
    instanceId,
    send: (names: string[]) => api.removeCategories(instanceId, names),
    patch: withoutCategories,
    succeeded: (names) => t("tagCategoryManagement.deleteEmptyCategories.toast.success", { count: names.length }),
    failed: t("tagCategoryManagement.deleteEmptyCategories.toast.error"),
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tagCategoryManagement.deleteEmptyCategories.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {emptyCategories.length === 0 ? (
              t("tagCategoryManagement.deleteEmptyCategories.noEmpty")
            ) : (
              <>
                {t("tagCategoryManagement.deleteEmptyCategories.confirm", { count: emptyCategories.length })}
                <div className="mt-3 max-h-40 overflow-y-auto">
                  <div className="text-sm space-y-1">
                    {emptyCategories.map(categoryName => (
                      <div key={categoryName} className="text-muted-foreground">
                        • {incognito.category(categoryName)}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("tagCategoryManagement.deleteEmptyCategories.cancel")}</AlertDialogCancel>
          {emptyCategories.length > 0 && (
            <AlertDialogAction onClick={() => removeCategories(emptyCategories)} variant="destructive">
              {t("tagCategoryManagement.deleteEmptyCategories.remove", { count: emptyCategories.length })}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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

  const unusedTags = tags.filter(tag => {
    const count = torrentCounts[`tag:${tag}`] || 0
    return count === 0
  })

  const deleteTags = useMetadataEdit({
    instanceId,
    send: (tags: string[]) => api.deleteTags(instanceId, tags),
    patch: withoutTags,
    succeeded: (tags) => t("tagCategoryManagement.deleteUnusedTags.toast.success", { count: tags.length }),
    failed: t("tagCategoryManagement.deleteUnusedTags.toast.error"),
  })

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tagCategoryManagement.deleteUnusedTags.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {unusedTags.length === 0 ? (
              t("tagCategoryManagement.deleteUnusedTags.noUnused")
            ) : (
              <>
                {t("tagCategoryManagement.deleteUnusedTags.confirm", { count: unusedTags.length })}
                <div className="mt-3 max-h-40 overflow-y-auto">
                  <div className="text-sm space-y-1">
                    {unusedTags.map(tag => (
                      <div key={tag} className="text-muted-foreground">
                        • {incognito.tag(tag)}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("tagCategoryManagement.deleteUnusedTags.cancel")}</AlertDialogCancel>
          {unusedTags.length > 0 && (
            <AlertDialogAction onClick={() => deleteTags(unusedTags)} variant="destructive">
              {t("tagCategoryManagement.deleteUnusedTags.delete", { count: unusedTags.length })}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
