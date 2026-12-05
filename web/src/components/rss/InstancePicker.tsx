/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { HardDrive } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useQueryClient } from "@tanstack/react-query"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { rssFeedsQuery } from "@/hooks/useRSS"
import { cn } from "@/lib/utils"
import type { InstanceResponse } from "@/types"

interface InstancePickerProps {
  instances: readonly InstanceResponse[]
  instanceId: number
  onPick: (instanceId: number) => void
}

export function InstancePicker({ instances, instanceId, onPick }: InstancePickerProps) {
  const { t } = useTranslation("rss")
  const queryClient = useQueryClient()
  const prefetch = (id: number) => {
    if (id !== instanceId) void queryClient.prefetchQuery(rssFeedsQuery(id))
  }

  return (
    <Select
      value={instanceId > 0 ? instanceId.toString() : ""}
      onValueChange={(value) => {
        const parsed = Number.parseInt(value, 10)
        if (!Number.isNaN(parsed)) onPick(parsed)
      }}
    >
      <SelectTrigger className="min-w-0 !w-[240px] !max-w-[240px]">
        <div className="flex min-w-0 items-center gap-2 overflow-hidden">
          <HardDrive className="size-4 shrink-0" />
          <span className="truncate">
            <SelectValue placeholder={t("selectInstance.placeholder")} />
          </span>
        </div>
      </SelectTrigger>
      <SelectContent>
        {instances.map((inst) => (
          <SelectItem
            key={inst.id}
            value={inst.id.toString()}
            onPointerEnter={() => prefetch(inst.id)}
            onFocus={() => prefetch(inst.id)}
          >
            <div className="flex max-w-52 items-center gap-2">
              <span className="truncate">{inst.name}</span>
              <span aria-hidden="true" className={cn("ml-auto size-2 shrink-0 rounded-full", inst.connected ? "bg-success" : "bg-destructive")} />
              {inst.connected ? (
                <span className="sr-only">{t("common:header.connected")}</span>
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">{t("common:header.disconnected")}</span>
              )}
            </div>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
