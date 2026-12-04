/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAddRSSFeed, useAddRSSFolder } from "@/hooks/useRSS"
import { getFolderPaths } from "@/lib/rss-tree"
import type { RSSItems } from "@/types"
import { toastFailure } from "./rss-toast"

const ROOT_FOLDER_VALUE = "__root__"

interface AddFeedDialogProps {
  instanceId: number
  open: boolean
  onOpenChange: (open: boolean) => void
  feedsData: RSSItems | undefined
}

export function AddFeedDialog({ instanceId, open, onOpenChange, feedsData }: AddFeedDialogProps) {
  const { t } = useTranslation("rss")
  const [url, setUrl] = useState("")
  const [path, setPath] = useState(ROOT_FOLDER_VALUE)
  const addFeed = useAddRSSFeed(instanceId)

  const folders = useMemo(() => getFolderPaths(feedsData), [feedsData])

  const handleSubmit = async () => {
    if (!url.trim()) {
      toast.error(t("toast.urlRequired"))
      return
    }

    try {
      const result = await addFeed.mutateAsync({
        url: url.trim(),
        path: path === ROOT_FOLDER_VALUE ? undefined : path,
      })
      if (result?.warning) {
        toast.warning(result.warning)
      } else {
        toast.success(t("toast.feedAdded"))
      }
      setUrl("")
      setPath(ROOT_FOLDER_VALUE)
      onOpenChange(false)
    } catch (err) {
      toastFailure(t("toast.failedToAddFeed"), err)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addFeedDialog.title")}</DialogTitle>
          <DialogDescription>{t("addFeedDialog.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="feed-url">{t("addFeedDialog.feedUrl")}</Label>
            <Input
              id="feed-url"
              placeholder={t("addFeedDialog.feedUrlPlaceholder")}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="feed-path">{t("addFeedDialog.folder")}</Label>
            <Select value={path} onValueChange={setPath}>
              <SelectTrigger id="feed-path">
                <SelectValue placeholder={t("addFeedDialog.root")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ROOT_FOLDER_VALUE}>{t("addFeedDialog.root")}</SelectItem>
                {folders.map((folder) => (
                  <SelectItem key={folder} value={folder}>
                    {folder}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("addFeedDialog.cancel")}
          </Button>
          <Button onClick={handleSubmit} pending={addFeed.isPending}>
            {t("addFeedDialog.addFeed")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface AddFolderDialogProps {
  instanceId: number
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AddFolderDialog({ instanceId, open, onOpenChange }: AddFolderDialogProps) {
  const { t } = useTranslation("rss")
  const [path, setPath] = useState("")
  const addFolder = useAddRSSFolder(instanceId)

  const handleSubmit = () => {
    if (!path.trim()) {
      toast.error(t("toast.folderNameRequired"))
      return
    }
    setPath("")
    onOpenChange(false)
    addFolder.mutateAsync({ path: path.trim() }).catch((error) => {
      toastFailure(t("toast.failedToCreateFolder"), error)
      setPath((current) => current === "" ? path : current)
      onOpenChange(true)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addFolderDialog.title")}</DialogTitle>
          <DialogDescription>{t("addFolderDialog.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="folder-path">{t("addFolderDialog.folderPath")}</Label>
            <Input
              id="folder-path"
              placeholder={t("addFolderDialog.folderPathPlaceholder")}
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("addFolderDialog.cancel")}
          </Button>
          <Button onClick={handleSubmit}>
            {t("addFolderDialog.createFolder")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
