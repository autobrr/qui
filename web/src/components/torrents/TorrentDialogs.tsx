/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import {
  buildTagEditorItems,
  buildTagUpdatePlan,
  cycleTagSelectionState,
  hasTagUpdatePlan,
  sortTags,
  type TagEditorItem,
  type TagUpdatePlan
} from "@/lib/tag-editor"
import { cn, formatCount } from "@/lib/utils"
import { usePathAutocomplete } from "@/hooks/usePathAutocomplete"
import type { Category, InstanceCapabilities, Torrent } from "@/types"
import { skipToken, useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { AlertTriangle, Loader2, Plus } from "lucide-react"
import type { ChangeEvent, KeyboardEvent, MouseEvent } from "react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { listCategoryChoices } from "./category-choices"
import { TagListPlaceholder } from "./TagListPlaceholder"
import { canReadTagBaseline, tagBaselineQuery, type TagSelectionRequest } from "./tag-baseline"
export { ShareLimitDialog } from "./ShareLimitDialog"
export { SpeedLimitsDialog } from "./SpeedLimitsDialog"
export type { TorrentLimitSnapshot } from "./torrentLimitDialogHelpers"

const NO_TAG_SELECTION: TagSelectionRequest = { instanceId: -1 }

interface TagEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  availableTags: string[] | null
  selectedTorrents: Torrent[]
  hashCount: number
  selectionRequest?: TagSelectionRequest
  onConfirm: (plan: TagUpdatePlan) => void
  isLoadingTags?: boolean
}

export const TagEditorDialog = memo(function TagEditorDialog({
  open,
  onOpenChange,
  availableTags,
  selectedTorrents,
  hashCount,
  selectionRequest,
  onConfirm,
  isLoadingTags = false,
}: TagEditorDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [items, setItems] = useState<TagEditorItem[]>([])
  const [newTag, setNewTag] = useState("")
  const hasEditedRef = useRef(false)
  const previousOpenRef = useRef(false)
  const previousSelectionRequestKeyRef = useRef<string | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const baselineRequest = selectionRequest ?? NO_TAG_SELECTION
  const requiresRemoteBaseline = hashCount > selectedTorrents.length
  const canFetchRemoteBaseline = canReadTagBaseline(baselineRequest)
  const baselineOptions = tagBaselineQuery(baselineRequest)
  const baselineQuery = useQuery({
    ...baselineOptions,
    enabled: open && requiresRemoteBaseline && canFetchRemoteBaseline,
  })
  const selectionRequestKey = JSON.stringify(baselineOptions.queryKey)
  const selectedTorrentTagsKey = useMemo(
    () => JSON.stringify(requiresRemoteBaseline ? [] : selectedTorrents.map(torrent => torrent.tags)),
    [requiresRemoteBaseline, selectedTorrents]
  )
  const selectedTorrentTagValues = useMemo(
    () => JSON.parse(selectedTorrentTagsKey) as string[],
    [selectedTorrentTagsKey]
  )
  const baselineValues = baselineQuery.data?.values
  const selectionTagValues = useMemo(
    () => requiresRemoteBaseline ? baselineValues ?? [] : selectedTorrentTagValues,
    [requiresRemoteBaseline, baselineValues, selectedTorrentTagValues]
  )
  const selectionBaselineError = !requiresRemoteBaseline
    ? null
    : !canFetchRemoteBaseline
      ? t("dialogs.tagEditor.baselineError")
      : baselineQuery.error
        ? baselineQuery.error.message || t("dialogs.tagEditor.baselineError")
        : null
  const isLoadingSelectionTags = requiresRemoteBaseline && canFetchRemoteBaseline && baselineValues === undefined && !baselineQuery.error

  useEffect(() => {
    if (!open) {
      setItems([])
      setNewTag("")
      hasEditedRef.current = false
      previousOpenRef.current = false
      previousSelectionRequestKeyRef.current = null
      return
    }

    const didOpen = !previousOpenRef.current
    const selectionRequestChanged = previousSelectionRequestKeyRef.current !== selectionRequestKey
    if (didOpen || selectionRequestChanged) {
      setNewTag("")
      hasEditedRef.current = false
      setItems([])
    }
    previousOpenRef.current = true
    previousSelectionRequestKeyRef.current = selectionRequestKey
  }, [open, selectionRequestKey])

  useEffect(() => {
    if (!open || isLoadingTags || isLoadingSelectionTags || hasEditedRef.current || selectionBaselineError) {
      return
    }

    setItems(buildTagEditorItems(availableTags, selectionTagValues, hashCount))
  }, [availableTags, hashCount, isLoadingSelectionTags, isLoadingTags, open, selectionBaselineError, selectionTagValues])

  const knownTagSet = useMemo(() => new Set(availableTags ?? []), [availableTags])
  const updatePlan = useMemo(() => buildTagUpdatePlan(items), [items])
  const hasChanges = hasTagUpdatePlan(updatePlan)
  const isLoadingState = isLoadingTags || isLoadingSelectionTags
  const shouldUseVirtualization = items.length > 50

  const virtualizer = useVirtualizer({
    count: shouldUseVirtualization ? items.length : 0,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 40,
    overscan: 5,
  })

  const resetItems = useCallback(() => {
    hasEditedRef.current = false
    setItems(buildTagEditorItems(availableTags, selectionTagValues, hashCount))
    setNewTag("")
  }, [availableTags, hashCount, selectionTagValues])

  const handleConfirm = useCallback((): void => {
    if (!hasChanges) {
      onOpenChange(false)
      return
    }

    onConfirm(updatePlan)
    setNewTag("")
  }, [hasChanges, onConfirm, onOpenChange, updatePlan])

  const handleCancel = useCallback((): void => {
    setNewTag("")
    onOpenChange(false)
  }, [onOpenChange])

  const toggleTag = useCallback((tag: string): void => {
    if (!isLoadingTags && !isLoadingSelectionTags) {
      hasEditedRef.current = true
    }
    setItems(prev => prev.map((item) => {
      if (item.tag !== tag) {
        return item
      }

      return {
        ...item,
        state: cycleTagSelectionState(item.state),
      }
    }))
  }, [isLoadingSelectionTags, isLoadingTags])

  const clearAll = useCallback((): void => {
    if (!isLoadingTags && !isLoadingSelectionTags) {
      hasEditedRef.current = true
    }
    setItems(prev => prev.map(item => item.state === "off" ? item : { ...item, state: "off" }))
  }, [isLoadingSelectionTags, isLoadingTags])

  const addNewTag = useCallback((tagToAdd: string): void => {
    if (isLoadingTags || isLoadingSelectionTags) {
      return
    }

    const trimmedTag = tagToAdd.trim()
    if (!trimmedTag) {
      return
    }

    hasEditedRef.current = true
    setItems((prev) => {
      const existing = prev.find(item => item.tag === trimmedTag)
      if (existing) {
        return prev.map(item => item.tag === trimmedTag ? { ...item, state: "on" } : item)
      }

      return sortTags([...prev.map(item => item.tag), trimmedTag]).map((tag) => {
        if (tag !== trimmedTag) {
          return prev.find(item => item.tag === tag) as TagEditorItem
        }

        return {
          tag,
          initialState: "off",
          state: "on",
        }
      })
    })
    setNewTag("")
  }, [isLoadingSelectionTags, isLoadingTags])

  const renderTagRow = useCallback((item: TagEditorItem) => {
    const isNew = !knownTagSet.has(item.tag)

    return (
      <button
        key={item.tag}
        type="button"
        onClick={() => toggleTag(item.tag)}
        className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left hover:bg-muted/60"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Checkbox
            checked={item.state === "mixed" ? "indeterminate" : item.state === "on"}
            className="pointer-events-none"
          />
          <span className={cn("truncate text-sm font-medium", isNew && "text-primary italic")}>
            {incognito.tag(item.tag)}
          </span>
          {isNew && <span className="text-xs text-muted-foreground">{t("dialogs.tagEditor.new")}</span>}
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">
          {item.state === "mixed" ? t("dialogs.tagEditor.mixed") : item.state === "on" ? t("dialogs.tagEditor.on") : t("dialogs.tagEditor.off")}
        </span>
      </button>
    )
  }, [knownTagSet, toggleTag, incognito, t])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("dialogs.tagEditor.title", { count: hashCount, total: formatCount(hashCount) })}</DialogTitle>
          <DialogDescription>
            {t("dialogs.tagEditor.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-4">
          {selectionBaselineError ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              <div className="font-medium">{t("dialogs.tagEditor.loadFailed")}</div>
              <div>{selectionBaselineError}</div>
            </div>
          ) : isLoadingState ? (
            <TagListPlaceholder tags={availableTags} />
          ) : items.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>{t("dialogs.tagEditor.availableTags")}</Label>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={resetItems} disabled={!hasChanges}>
                    {t("dialogs.tagEditor.reset")}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={clearAll}>
                    {t("dialogs.tagEditor.clearAll")}
                  </Button>
                </div>
              </div>
              <div
                ref={scrollContainerRef}
                className="h-48 border rounded-md p-3 overflow-y-auto"
              >
                {shouldUseVirtualization ? (
                  <div
                    style={{
                      height: `${virtualizer.getTotalSize()}px`,
                      width: "100%",
                      position: "relative",
                    }}
                  >
                    {virtualizer.getVirtualItems().map((virtualRow) => {
                      const item = items[virtualRow.index]
                      return (
                        <div
                          key={item.tag}
                          data-index={virtualRow.index}
                          ref={virtualizer.measureElement}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            transform: `translateY(${virtualRow.start}px)`,
                          }}
                        >
                          {renderTagRow(item)}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {items.map(renderTagRow)}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              {t("dialogs.tagEditor.noTags")}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="newTag">{t("dialogs.tagEditor.addNewTag")}</Label>
            <div className="flex gap-2">
              <Input
                id="newTag"
                value={newTag}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setNewTag(e.target.value)}
                placeholder={t("dialogs.tagEditor.enterNewTag")}
                disabled={isLoadingState}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === "Enter" && newTag.trim()) {
                    e.preventDefault()
                    addNewTag(newTag)
                  }
                }}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={t("dialogs.tagEditor.addTag")}
                      onClick={() => addNewTag(newTag)}
                      disabled={isLoadingState || !newTag.trim()}
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{t("dialogs.tagEditor.addTag")}</TooltipContent>
              </Tooltip>
            </div>
          </div>

          {hasChanges ? (
            <div className="text-sm text-muted-foreground wrap-anywhere">
              {updatePlan.add.length > 0 && (
                <div>{t("dialogs.tagEditor.addEverywhere", { tags: updatePlan.add.map(incognito.tag).join(", ") })}</div>
              )}
              {updatePlan.remove.length > 0 && (
                <div>{t("dialogs.tagEditor.removeEverywhere", { tags: updatePlan.remove.map(incognito.tag).join(", ") })}</div>
              )}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">
              {t("dialogs.tagEditor.noTagChanges")}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>{t("dialogs.tagEditor.cancel")}</Button>
          <Button onClick={handleConfirm} disabled={!hasChanges || isLoadingState || Boolean(selectionBaselineError)}>{t("dialogs.applyCount", { count: hashCount, total: formatCount(hashCount) })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

interface SetCategoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  availableCategories: Record<string, Category>
  hashCount: number
  onConfirm: (category: string) => void
  initialCategory?: string
  isLoadingCategories?: boolean
  useSubcategories?: boolean
}

interface SetLocationDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hashCount: number
  onConfirm: (location: string) => void
  isPending?: boolean
  initialLocation?: string
  instanceId?: number
  capabilities?: InstanceCapabilities | null
}

export const SetLocationDialog = memo(function SetLocationDialog({
  open,
  onOpenChange,
  hashCount,
  onConfirm,
  isPending = false,
  initialLocation = "",
  instanceId = 0,
  capabilities,
}: SetLocationDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [location, setLocation] = useState("")
  const [picked, setPicked] = useState("")
  const wasOpen = useRef(false)
  const pickLocation = useCallback((path: string) => {
    setLocation(path)
    setPicked(path)
  }, [])
  const hidePicked = incognito.on && location !== "" && location === picked

  const supportsPathAutocomplete = capabilities?.supportsPathAutocomplete ?? false

  const {
    suggestions,
    handleInputChange: handleAutocompleteChange,
    handleSelect,
    handleKeyDown: handleAutocompleteKeyDown,
    handleBlur: handleAutocompleteBlur,
    highlightedIndex,
    showSuggestions,
    inputRef: autocompleteInputRef,
    listRef: suggestionListRef,
  } = usePathAutocomplete(pickLocation, instanceId)

  const inputRef = useRef<HTMLInputElement>(null)
  const effectiveInputRef = supportsPathAutocomplete ? autocompleteInputRef : inputRef

  useEffect(() => {
    if (open && !wasOpen.current) {
      const prefill = incognito.on ? "" : initialLocation
      setLocation(prefill)
      if (supportsPathAutocomplete) {
        handleAutocompleteChange(prefill)
      }
      setTimeout(() => effectiveInputRef.current?.focus(), 0)
    }
    wasOpen.current = open
  }, [open, initialLocation, incognito.on, supportsPathAutocomplete, handleAutocompleteChange, effectiveInputRef])

  const handleConfirm = useCallback(() => {
    if (location.trim()) {
      onConfirm(location.trim())
    }
  }, [location, onConfirm])

  const handleCancel = useCallback(() => {
    setLocation("")
    onOpenChange(false)
  }, [onOpenChange])

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>) => {
    if (supportsPathAutocomplete) {
      handleAutocompleteKeyDown(e)
    }
    if (e.key === "Enter" && !e.defaultPrevented && !isPending && location.trim()) {
      e.preventDefault()
      handleConfirm()
    }
  }, [isPending, location, handleConfirm, supportsPathAutocomplete, handleAutocompleteKeyDown])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("dialogs.setLocation.title", { count: hashCount, total: formatCount(hashCount) })}</DialogTitle>
          <DialogDescription>
            {t("dialogs.setLocation.description", { count: hashCount })}
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-4">
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{t("dialogs.locationWarning.description")}</AlertDescription>
          </Alert>
          <div className="space-y-2">
            <Label htmlFor="location">{t("dialogs.setLocation.location")}</Label>
            <Input
              ref={effectiveInputRef}
              id="location"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={hidePicked ? "" : location}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                setLocation(e.target.value)
                setPicked("")
                if (supportsPathAutocomplete) {
                  handleAutocompleteChange(e.target.value)
                }
              }}
              onKeyDown={handleKeyDown}
              onBlur={supportsPathAutocomplete ? handleAutocompleteBlur : undefined}
              placeholder={hidePicked ? incognito.savePath(location) : incognito.on && initialLocation ? incognito.savePath(initialLocation) : t("dialogs.setLocation.placeholder")}
              disabled={isPending}
            />
            {supportsPathAutocomplete && showSuggestions && suggestions.length > 0 && (
              <div className="relative">
                <div ref={suggestionListRef} className="absolute z-50 mt-1 left-0 right-0 rounded-md border bg-popover text-popover-foreground shadow-md">
                  <div className="max-h-55 overflow-y-auto py-1">
                    {suggestions.map((entry, idx) => (
                      <button
                        key={entry}
                        type="button"
                        className={cn(
                          "w-full px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground",
                          (highlightedIndex === idx) ? "bg-accent text-accent-foreground" : "hover:bg-accent/70"
                        )}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleSelect(entry)}
                      >
                        <TruncatedText className="block text-left" openOnTap={false}>{incognito.savePath(entry)}</TruncatedText>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel} disabled={isPending}>
            {t("dialogs.setLocation.cancel")}
          </Button>
          <Button onClick={handleConfirm} disabled={!location.trim()} pending={isPending}>
            {t("dialogs.setLocation.confirmCount", { count: hashCount, total: formatCount(hashCount) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

interface RenameTorrentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentName?: string
  onConfirm: (name: string) => void | Promise<void>
}

interface SetCommentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hashCount: number
  instanceId: number
  torrentHash?: string
  onConfirm: (comment: string) => void
}

export const SetCommentDialog = memo(function SetCommentDialog({
  open,
  onOpenChange,
  hashCount,
  instanceId,
  torrentHash,
  onConfirm,
}: SetCommentDialogProps) {
  const { t } = useTranslation("torrents")
  const [draft, setDraft] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  if (open !== wasOpen) {
    setWasOpen(open)
    setDraft(null)
  }

  const singleHash = open && hashCount === 1 && torrentHash ? torrentHash : null
  const { data: properties, isPending } = useQuery({
    queryKey: ["torrent-properties", instanceId, singleHash],
    queryFn: singleHash ? () => api.getTorrentProperties(instanceId, singleHash) : skipToken,
    staleTime: 30000,
    retry: false,
  })
  const isLoadingComment = singleHash !== null && isPending
  const comment = draft ?? (singleHash ? properties?.comment ?? "" : "")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          textareaRef.current?.focus({ preventScroll: true })
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("commentDialog.title")}{hashCount > 1 ? ` (${formatCount(hashCount)})` : ""}</DialogTitle>
          <DialogDescription>
            {hashCount > 1? t("commentDialog.descriptionMultiple"): t("commentDialog.descriptionSingle")}
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-2">
          <Label htmlFor="torrentComment">{t("commentDialog.label")}</Label>
          <Textarea
            ref={textareaRef}
            id="torrentComment"
            value={comment}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value)}
            placeholder={isLoadingComment ? t("commentDialog.loadingPlaceholder") : t("commentDialog.placeholder")}
            readOnly={isLoadingComment}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("commentDialog.cancel")}
          </Button>
          <Button onClick={() => onConfirm(comment)} disabled={isLoadingComment}>
            {t("commentDialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

export const RenameTorrentDialog = memo(function RenameTorrentDialog({
  open,
  onOpenChange,
  currentName = "",
  onConfirm,
}: RenameTorrentDialogProps) {
  const { t } = useTranslation("torrents")
  const [name, setName] = useState("")
  const wasOpen = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open && !wasOpen.current) {
      setName(currentName)
      setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0)
    }
    wasOpen.current = open
  }, [open, currentName])

  const handleConfirm = useCallback(() => {
    const trimmed = name.trim()
    if (!trimmed) return
    onConfirm(trimmed)
  }, [name, onConfirm])

  const handleClose = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setName("")
    }
    onOpenChange(nextOpen)
  }, [onOpenChange])

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("dialogs.renameTorrent.title")}</DialogTitle>
          <DialogDescription>
            {t("dialogs.renameTorrent.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="torrentName">{t("dialogs.renameTorrent.nameLabel")}</Label>
            <Input
              ref={inputRef}
              id="torrentName"
              value={name}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
              placeholder={t("dialogs.renameTorrent.placeholder")}
              onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Enter" && name.trim()) {
                  e.preventDefault()
                  handleConfirm()
                }
              }}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)}>
            {t("dialogs.renameTorrent.cancel")}
          </Button>
          <Button onClick={handleConfirm} disabled={!name.trim()}>
            {t("dialogs.renameTorrent.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

interface RenameTorrentFileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  files?: { name: string }[]
  isLoading?: boolean
  onConfirm: (payload: { oldPath: string; newPath: string }) => void | Promise<void>
  isPending?: boolean
  initialPath?: string
}

export const RenameTorrentFileDialog = memo(function RenameTorrentFileDialog({
  open,
  onOpenChange,
  files = [],
  isLoading = false,
  onConfirm,
  isPending = false,
  initialPath,
}: RenameTorrentFileDialogProps) {
  const { t } = useTranslation("torrents")
  const [newName, setNewName] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)

  const { folderPath, fileName } = useMemo(() => {
    if (!initialPath) return { folderPath: "", fileName: "" }
    const lastSlash = initialPath.lastIndexOf("/")
    if (lastSlash === -1) return { folderPath: "", fileName: initialPath }
    return {
      folderPath: initialPath.slice(0, lastSlash),
      fileName: initialPath.slice(lastSlash + 1),
    }
  }, [initialPath])

  const fileExists = useMemo(() => {
    return initialPath ? files.some(f => f.name === initialPath) : false
  }, [files, initialPath])

  useEffect(() => {
    if (open && fileName) {
      setNewName(fileName)
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus()
          const dotIndex = fileName.lastIndexOf(".")
          if (dotIndex > 0) {
            inputRef.current.setSelectionRange(0, dotIndex, "backward")
          } else {
            inputRef.current.select()
          }
          inputRef.current.scrollLeft = 0
        }
      }, 50)
    }
    if (!open) {
      setNewName("")
    }
  }, [open, fileName])

  const newPath = useMemo(() => {
    const trimmed = newName.trim()
    if (!trimmed) return ""
    return folderPath ? `${folderPath}/${trimmed}` : trimmed
  }, [folderPath, newName])

  const hasChanges = newName.trim() !== fileName

  const handleConfirm = useCallback(() => {
    if (!initialPath || !newName.trim()) return
    onConfirm({ oldPath: initialPath, newPath })
  }, [initialPath, newName, newPath, onConfirm])

  const handleClose = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setNewName("")
    }
    onOpenChange(nextOpen)
  }, [onOpenChange])

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="w-[calc(100vw-2.5rem)] max-w-md sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("dialogs.renameFile.title")}</DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-4">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              {t("dialogs.renameFile.loading")}
            </div>
          ) : !initialPath || !fileExists ? (
            <div className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground">
              {t("dialogs.renameFile.noFileSelected")}
            </div>
          ) : (
            <>
              {folderPath && (
                <div className="space-y-1.5">
                  <Label size="sm" className="text-muted-foreground">{t("dialogs.renameFile.location")}</Label>
                  <div className="text-xs font-mono text-muted-foreground bg-muted/50 rounded px-2.5 py-1.5 break-all">
                    {folderPath}/
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="fileName">{t("dialogs.renameFile.fileName")}</Label>
                <Input
                  ref={inputRef}
                  id="fileName"
                  value={newName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setNewName(e.target.value)}
                  placeholder={t("dialogs.renameFile.placeholder")}
                  disabled={isPending}
                  className="font-mono"
                  onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Enter" && !isPending && newName.trim() && hasChanges) {
                      e.preventDefault()
                      handleConfirm()
                    }
                  }}
                />
              </div>

            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)} disabled={isPending}>
            {t("dialogs.renameFile.cancel")}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!initialPath || !newName.trim() || !hasChanges || !fileExists}
            pending={isPending}
          >
            {t("dialogs.renameFile.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

interface RenameTorrentFolderDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  folders?: { name: string }[]
  isLoading?: boolean
  onConfirm: (payload: { oldPath: string; newPath: string }) => void | Promise<void>
  isPending?: boolean
  initialPath?: string
}

export const RenameTorrentFolderDialog = memo(function RenameTorrentFolderDialog({
  open,
  onOpenChange,
  folders = [],
  isLoading = false,
  onConfirm,
  isPending = false,
  initialPath,
}: RenameTorrentFolderDialogProps) {
  const { t } = useTranslation("torrents")
  const [selectedPath, setSelectedPath] = useState("")
  const [newName, setNewName] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)

  const sortedFolders = useMemo(() => {
    return folders.slice().sort((a, b) => a.name.localeCompare(b.name))
  }, [folders])

  const { parentPath, folderName } = useMemo(() => {
    const path = selectedPath || initialPath || ""
    if (!path) return { parentPath: "", folderName: "" }
    const lastSlash = path.lastIndexOf("/")
    if (lastSlash === -1) return { parentPath: "", folderName: path }
    return {
      parentPath: path.slice(0, lastSlash),
      folderName: path.slice(lastSlash + 1),
    }
  }, [selectedPath, initialPath])

  const folderExists = useMemo(() => {
    const path = selectedPath || initialPath
    return path ? folders.some(f => f.name === path) : false
  }, [folders, selectedPath, initialPath])

  useEffect(() => {
    if (open) {
      const path = initialPath || sortedFolders[0]?.name || ""
      setSelectedPath(path)
      if (path) {
        const segments = path.split("/")
        const name = segments[segments.length - 1] || path
        setNewName(name)
        setTimeout(() => {
          if (inputRef.current) {
            inputRef.current.focus()
            inputRef.current.select()
          }
        }, 50)
      }
    }
    if (!open) {
      setSelectedPath("")
      setNewName("")
    }
  }, [open, initialPath, sortedFolders])

  const newPath = useMemo(() => {
    const trimmed = newName.trim()
    if (!trimmed) return ""
    return parentPath ? `${parentPath}/${trimmed}` : trimmed
  }, [parentPath, newName])

  const hasChanges = newName.trim() !== folderName

  const handleConfirm = useCallback(() => {
    const path = selectedPath || initialPath
    if (!path || !newName.trim()) return
    onConfirm({ oldPath: path, newPath })
  }, [selectedPath, initialPath, newName, newPath, onConfirm])

  const handleFolderSelect = useCallback((value: string) => {
    setSelectedPath(value)
    const segments = value.split("/")
    setNewName(segments[segments.length - 1] || value)
  }, [])

  const handleClose = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setSelectedPath("")
      setNewName("")
    }
    onOpenChange(nextOpen)
  }, [onOpenChange])

  const showFolderSelector = !initialPath && sortedFolders.length > 1

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="w-[calc(100vw-2.5rem)] max-w-md sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("dialogs.renameFolder.title")}</DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-4 overflow-hidden">
          {isLoading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              {t("dialogs.renameFolder.loading")}
            </div>
          ) : sortedFolders.length === 0 ? (
            <div className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground">
              {t("dialogs.renameFolder.noFoldersAvailable")}
            </div>
          ) : (
            <>
              {showFolderSelector && (
                <div className="space-y-1.5">
                  <Label htmlFor="folderSelect">{t("dialogs.renameFolder.selectFolder")}</Label>
                  <Select value={selectedPath} onValueChange={handleFolderSelect}>
                    <SelectTrigger id="folderSelect" className="font-mono text-xs">
                      <SelectValue placeholder={t("dialogs.renameFolder.chooseFolder")} />
                    </SelectTrigger>
                    <SelectContent>
                      {sortedFolders.map((folder) => (
                        <SelectItem key={folder.name} value={folder.name} className="font-mono text-xs">
                          {folder.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {parentPath && (
                <div className="space-y-1.5">
                  <Label size="sm" className="text-muted-foreground">{t("dialogs.renameFolder.location")}</Label>
                  <div className="text-xs font-mono text-muted-foreground bg-muted/50 rounded px-2.5 py-1.5 break-all">
                    {parentPath}/
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="folderName">{t("dialogs.renameFolder.folderName")}</Label>
                <Input
                  ref={inputRef}
                  id="folderName"
                  value={newName}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setNewName(e.target.value)}
                  placeholder={t("dialogs.renameFolder.placeholder")}
                  disabled={isPending}
                  className="font-mono"
                  onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Enter" && !isPending && newName.trim() && hasChanges) {
                      e.preventDefault()
                      handleConfirm()
                    }
                  }}
                />
              </div>


              <p className="text-xs text-muted-foreground">
                {t("dialogs.renameFolder.moveWarning")}
              </p>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)} disabled={isPending}>
            {t("dialogs.renameFolder.cancel")}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!folderExists || !newName.trim() || !hasChanges}
            pending={isPending}
          >
            {t("dialogs.renameFolder.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

export const SetCategoryDialog = memo(function SetCategoryDialog({
  open,
  onOpenChange,
  availableCategories,
  hashCount,
  onConfirm,
  initialCategory = "",
  isLoadingCategories = false,
  useSubcategories = false,
}: SetCategoryDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const [choice, setChoice] = useState<{ source: "list" | "typed"; category: string }>({ source: "list", category: "" })
  const [searchQuery, setSearchQuery] = useState("")
  const [dialogCategories, setDialogCategories] = useState<Record<string, Category>>({})
  const [dialogUseSubcategories, setDialogUseSubcategories] = useState(useSubcategories)
  const wasOpen = useRef(false)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const availableCategoryCount = Object.keys(availableCategories || {}).length
  const dialogCategoryCount = Object.keys(dialogCategories).length

  useEffect(() => {
    if (open && !wasOpen.current) {
      setChoice({ source: "list", category: initialCategory })
      setSearchQuery("")
      setDialogCategories(availableCategories || {})
      setDialogUseSubcategories(useSubcategories)
    } else if (open && dialogCategoryCount === 0 && availableCategoryCount > 0) {
      setDialogCategories(availableCategories || {})
      setDialogUseSubcategories(useSubcategories)
    } else if (!open && wasOpen.current) {
      setDialogCategories({})
      setDialogUseSubcategories(useSubcategories)
    }
    wasOpen.current = open
  }, [availableCategories, availableCategoryCount, dialogCategoryCount, initialCategory, open, useSubcategories])

  const handleConfirm = useCallback(() => {
    onConfirm(choice.category)
  }, [choice.category, onConfirm])

  const handleCancel = useCallback(() => {
    setChoice({ source: "list", category: "" })
    setSearchQuery("")
    onOpenChange(false)
  }, [onOpenChange])

  const filteredCategories = useMemo(
    () => listCategoryChoices(dialogCategories, dialogUseSubcategories, searchQuery, incognito),
    [dialogCategories, dialogUseSubcategories, searchQuery, incognito]
  )

  const showLoadingCategories = isLoadingCategories && dialogCategoryCount === 0
  const showSearch = !showLoadingCategories && dialogCategoryCount > 10
  const hiddenUnlistedCategory = incognito.on && choice.source === "list" && choice.category !== "" && !Object.hasOwn(dialogCategories, choice.category)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("dialogs.setCategory.title", { count: hashCount, total: formatCount(hashCount) })}</DialogTitle>
          <DialogDescription>
            {t("dialogs.setCategory.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-4">
          <div className={showSearch ? "space-y-2" : "hidden"} aria-hidden={!showSearch}>
            {showSearch && (
              <>
                <Label htmlFor="categorySearch">{t("dialogs.setCategory.searchCategories")}</Label>
                <Input
                  id="categorySearch"
                  placeholder={t("dialogs.setCategory.searchPlaceholder")}
                  value={searchQuery}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                />
              </>
            )}
          </div>

          <div className="space-y-2">
            <Label>{t("dialogs.setCategory.selectCategory")}</Label>
            <div
              ref={scrollContainerRef}
              className="max-h-64 border rounded-md overflow-y-auto"
            >
              {showLoadingCategories ? (
                <div className="p-3 flex items-center justify-center">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span className="text-sm">{t("dialogs.setCategory.loadingCategories")}</span>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setChoice({ source: "list", category: "" })}
                    className={`w-full text-left px-3 py-2 hover:bg-accent transition-colors ${
                      choice.source === "list" && choice.category === "" ? "bg-accent" : ""
                    }`}
                  >
                    <span className="text-sm text-muted-foreground italic">{t("dialogs.setCategory.noCategory")}</span>
                  </button>

                  <div>
                    {filteredCategories.map((category) => (
                      <Tooltip key={category.name} disabled={category.fullName === category.displayName}>
                        <TooltipTrigger asChild openOnTap>
                          <button
                            type="button"
                            onClick={() => setChoice({ source: "list", category: category.name })}
                            className={`w-full text-left px-3 py-2 hover:bg-accent transition-colors ${
                              choice.source === "list" && choice.category === category.name ? "bg-accent" : ""
                            }`}
                          >
                            <span
                              className="text-sm"
                              style={category.level > 0 ? { paddingLeft: category.level * 12 } : undefined}
                            >
                              {category.displayName}
                            </span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{category.fullName}</TooltipContent>
                      </Tooltip>
                    ))}
                  </div>

                  {filteredCategories.length === 0 && searchQuery && (
                    <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                      {t("dialogs.setCategory.noCategoriesFound", { query: searchQuery })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="newCategory">{t("dialogs.setCategory.createNew")}</Label>
            <Input
              id="newCategory"
              placeholder={hiddenUnlistedCategory ? incognito.category(choice.category) : t("dialogs.setCategory.createPlaceholder")}
              value={!hiddenUnlistedCategory && (choice.source === "typed" || !Object.hasOwn(dialogCategories, choice.category)) ? choice.category : ""}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setChoice({ source: e.target.value ? "typed" : "list", category: e.target.value })}
              onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Enter") {
                  handleConfirm()
                }
              }}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>{t("dialogs.tagEditor.cancel")}</Button>
          <Button onClick={handleConfirm}>
            {t("dialogs.setCategory.confirmCount", { count: hashCount, total: formatCount(hashCount) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

interface CreateAndAssignCategoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hashCount: number
  onConfirm: (category: string) => void
  isPending?: boolean
}

export const CreateAndAssignCategoryDialog = memo(function CreateAndAssignCategoryDialog({
  open,
  onOpenChange,
  hashCount,
  onConfirm,
  isPending = false,
}: CreateAndAssignCategoryDialogProps) {
  const { t } = useTranslation("torrents")
  const [categoryName, setCategoryName] = useState("")
  const wasOpen = useRef(false)

  useEffect(() => {
    if (open && !wasOpen.current) {
      setCategoryName("")
    }
    wasOpen.current = open
  }, [open])

  const handleConfirm = useCallback(() => {
    if (categoryName.trim()) {
      onConfirm(categoryName.trim())
      setCategoryName("")
    }
  }, [categoryName, onConfirm])

  const handleCancel = useCallback(() => {
    setCategoryName("")
    onOpenChange(false)
  }, [onOpenChange])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("dialogs.createAndAssignCategory.title")}</DialogTitle>
          <DialogDescription>
            {t("dialogs.createAndAssignCategory.description", { count: hashCount, total: formatCount(hashCount) })}
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-2">
          <Label htmlFor="categoryName">{t("dialogs.createAndAssignCategory.categoryName")}</Label>
          <Input
            id="categoryName"
            placeholder={t("dialogs.createAndAssignCategory.placeholder")}
            value={categoryName}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setCategoryName(e.target.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              if (e.key === "Enter" && categoryName.trim()) {
                handleConfirm()
              }
            }}
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>{t("dialogs.createAndAssignCategory.cancel")}</Button>
          <Button
            onClick={handleConfirm}
            disabled={isPending || !categoryName.trim()}
          >
            {t("dialogs.createAndAssignCategory.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})


function isHttpsVersionOf(candidateURL: string, url: string): boolean {
  if (!candidateURL.startsWith("https://")) return false
  try {
    const candidate = new URL(candidateURL)
    const parsed = new URL(url)
    return (
      candidate.hostname.toLowerCase() === parsed.hostname.toLowerCase() &&
      candidate.pathname === parsed.pathname &&
      candidate.search === parsed.search
    )
  } catch {
    return false
  }
}

interface EditTrackerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instanceId: number
  tracker: string
  trackerURLs?: string[]
  loadingURLs?: boolean
  selectedHashes: string[]
  onConfirm: (oldURL: string, newURL: string) => void
  isPending?: boolean
  torrentCount?: number
  scanProgress?: ScanProgress
  onConvertHttpToHttps?: () => void
  isConverting?: boolean
  convertProgress?: ScanProgress
}

interface ScanProgress {
  done: number
  total: number
}

export const EditTrackerDialog = memo(function EditTrackerDialog({
  open,
  onOpenChange,
  instanceId: _instanceId, // eslint-disable-line @typescript-eslint/no-unused-vars
  tracker,
  trackerURLs = [],
  loadingURLs = false,
  selectedHashes,
  onConfirm,
  isPending = false,
  torrentCount,
  scanProgress,
  onConvertHttpToHttps,
  isConverting = false,
  convertProgress,
}: EditTrackerDialogProps) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const shownTracker = incognito.tracker(tracker)
  const maskOldURL = incognito.on && trackerURLs.length === 1
  const [oldURL, setOldURL] = useState("")
  const [newURL, setNewURL] = useState("")
  const wasOpen = useRef(false)

  useEffect(() => {
    if (open && !wasOpen.current) {
      if (trackerURLs && trackerURLs.length > 0) {
        setOldURL(trackerURLs[0])
      } else {
        setOldURL("")
      }
      setNewURL("")
    }
    wasOpen.current = open
  }, [open, tracker, trackerURLs])

  useEffect(() => {
    if (!open) return
    if (trackerURLs.includes(oldURL)) return
    if (oldURL.startsWith("http://")) {
      const httpsMatch = trackerURLs.find((url) => isHttpsVersionOf(url, oldURL))
      if (httpsMatch) {
        setOldURL(httpsMatch)
        return
      }
    }
    if (trackerURLs.length > 0) {
      setOldURL(trackerURLs[0])
    }
  }, [open, oldURL, trackerURLs])

  const handleConfirm = useCallback((event: MouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    if (oldURL.trim() && newURL.trim()) {
      onConfirm(oldURL.trim(), newURL.trim())
    }
  }, [oldURL, newURL, onConfirm])

  const handleCancel = useCallback((): void => {
    setOldURL("")
    setNewURL("")
    onOpenChange(false)
  }, [onOpenChange])

  const hashCount = selectedHashes.length
  const isFilteredMode = hashCount === 0
  const confirmCount = hashCount || torrentCount

  const hasHttpUrls = useMemo(
    () => trackerURLs.some((url) => url.startsWith("http://")),
    [trackerURLs]
  )

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("dialogs.editTracker.title")} - {shownTracker}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("dialogs.editTracker.description", { tracker: shownTracker })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="oldURL">{t("dialogs.editTracker.currentUrl")}</Label>
            {loadingURLs ? (
              <div className="flex items-center justify-center py-3 text-sm text-muted-foreground">
                <span className="animate-pulse">
                  {scanProgress ? t("dialogs.editTracker.scanningProgress", { done: formatCount(scanProgress.done), total: formatCount(scanProgress.total) }) : t("dialogs.editTracker.loadingUrls")}
                </span>
              </div>
            ) : trackerURLs && trackerURLs.length > 1 ? (
              <div className="space-y-2">
                <select
                  className="w-full px-3 py-2 text-sm font-mono border rounded-md bg-background"
                  value={oldURL}
                  onChange={(e) => setOldURL(e.target.value)}
                >
                  <option value="">{t("dialogs.editTracker.selectTrackerUrl")}</option>
                  {trackerURLs.map((url) => (
                    <option key={url} value={url}>
                      {incognito.tracker(url)}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {t("dialogs.editTracker.multipleUrlsHelp")}
                </p>
              </div>
            ) : (
              <>
                <Input
                  id="oldURL"
                  value={maskOldURL ? incognito.tracker(oldURL) : oldURL}
                  onChange={(e) => setOldURL(e.target.value)}
                  readOnly={maskOldURL}
                  placeholder={trackerURLs.length === 0 ? t("dialogs.editTracker.currentUrlPlaceholder", { tracker: shownTracker }) : ""}
                  className="font-mono text-sm"
                />
                {trackerURLs.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("dialogs.editTracker.currentUrlNoDetectedHelp")}
                  </p>
                )}
                {trackerURLs.length === 1 && (
                  <p className="text-xs text-muted-foreground">
                    {t("dialogs.editTracker.currentUrlDetectedHelp")}
                  </p>
                )}
              </>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="newURL">{t("dialogs.editTracker.newUrl")}</Label>
            <Input
              id="newURL"
              value={newURL}
              onChange={(e) => setNewURL(e.target.value)}
              placeholder={t("dialogs.editTracker.newUrlPlaceholder", { tracker: shownTracker })}
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              {t("dialogs.editTracker.newUrlHelp")}
            </p>
          </div>
          {isFilteredMode && (
            <div className="bg-muted p-3 rounded-md">
              <p className="text-sm text-muted-foreground">
                <strong>{t("dialogs.editTracker.noteLabel")}</strong> {t("dialogs.editTracker.filteredModeNote")}
              </p>
            </div>
          )}
          {hasHttpUrls && onConvertHttpToHttps && (
            <div className="pt-2 border-t">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onConvertHttpToHttps}
                disabled={isConverting || loadingURLs || isPending}
                className="w-full"
              >
                {!isConverting ? t("dialogs.editTracker.convertHttpToHttps") : convertProgress ? t("dialogs.editTracker.convertingProgress", { done: formatCount(convertProgress.done), total: formatCount(convertProgress.total) }) : t("dialogs.editTracker.converting")}
              </Button>
              <p className="text-xs text-muted-foreground mt-1">
                {t("dialogs.editTracker.convertHttpToHttpsHelp")}
              </p>
            </div>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={handleCancel}>{t("dialogs.editTracker.cancel")}</AlertDialogCancel>
          <Button
            onClick={handleConfirm}
            pending={isPending}
            disabled={!oldURL.trim() || !newURL.trim() || oldURL === newURL || loadingURLs || isConverting}
          >
            {confirmCount ? t("dialogs.editTracker.confirmCount", { count: confirmCount, total: formatCount(confirmCount) }) : t("dialogs.editTracker.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
})

interface TmmConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  enable: boolean
  onConfirm: () => void
}

export const TmmConfirmDialog = memo(function TmmConfirmDialog({
  open,
  onOpenChange,
  count,
  enable,
  onConfirm,
}: TmmConfirmDialogProps) {
  const { t } = useTranslation("torrents")
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-warning" />
            {enable ? t("dialogs.tmm.enableTitle", { count, total: formatCount(count) }) : t("dialogs.tmm.disableTitle", { count, total: formatCount(count) })}
          </DialogTitle>
          <DialogDescription>
            {enable ? t("dialogs.tmm.enableDescription", { count }) : t("dialogs.tmm.disableDescription", { count })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("dialogs.tmm.cancel")}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {enable ? t("dialogs.tmm.enableCount", { count, total: formatCount(count) }) : t("dialogs.tmm.disableCount", { count, total: formatCount(count) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})
