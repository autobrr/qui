/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { InstanceForm } from "@/components/instances/InstanceForm"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useInstances } from "@/hooks/useInstances"
import { formatErrorMessage } from "@/lib/format-error-message"
import { useLoadingAge } from "@/lib/loading-handoff"
import type { InstanceResponse } from "@/types"
import { Loader2, Plus, Power } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export function AddStage({ label }: { label: string }) {
  const { t } = useTranslation("common")

  return (
    <div className="flex h-screen animate-appear items-center justify-center bg-background p-4" style={useLoadingAge()}>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t("header.addTorrent")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {label}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

export function NoActiveInstance({ instances, onCancel }: { instances: InstanceResponse[]; onCancel: () => void }) {
  const { t } = useTranslation(["torrents", "common", "instances"])
  const { setInstanceStatus } = useInstances()
  const [addOpen, setAddOpen] = useState(false)

  const enable = (id: number) => {
    setInstanceStatus({ id, isActive: true }, {
      onError: (error) => {
        toast.error(t("card.toast.statusUpdateFailedTitle", { ns: "instances" }), { description: formatErrorMessage(error.message) })
      },
    })
  }

  return (
    <div className="flex h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t("torrents:addRoute.noActiveInstance.title")}</CardTitle>
          <CardDescription>
            {instances.length === 0 ? t("torrents:addRoute.noActiveInstance.noneDescription") : t("torrents:addRoute.noActiveInstance.disabledDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {instances.length === 0 ? (
            <Button className="w-full" onClick={() => setAddOpen(true)}>
              <Plus aria-hidden="true" />
              {t("torrents:addRoute.noActiveInstance.addInstance")}
            </Button>
          ) : instances.map((instance) => (
            <Button key={instance.id} variant="outline" className="w-full justify-start" onClick={() => enable(instance.id)}>
              <Power aria-hidden="true" />
              <span className="min-w-0 truncate">{t("torrents:routes.instanceTorrents.enableInstance", { name: instance.name })}</span>
            </Button>
          ))}
          <Button variant="ghost" className="w-full" onClick={onCancel}>
            {t("actions.cancel", { ns: "common" })}
          </Button>
        </CardContent>
      </Card>
      <InstanceForm open={addOpen} onOpenChange={setAddOpen} onSuccess={() => setAddOpen(false)} />
    </div>
  )
}
