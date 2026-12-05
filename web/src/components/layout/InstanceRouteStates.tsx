/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TablePlaceholder } from "@/components/kit/Placeholder"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useInstances } from "@/hooks/useInstances"
import { usePageTitle } from "@/hooks/usePageTitle"
import { formatErrorMessage } from "@/lib/format-error-message"
import type { InstanceResponse } from "@/types"
import { Link } from "@tanstack/react-router"
import { Power, SearchX, type LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export function InstanceLoading() {
  return (
    <div className="space-y-4 p-4 lg:p-6">
      <div className="flex gap-2">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-9 flex-1" />
      </div>
      <TablePlaceholder rows={12} columns={5} />
    </div>
  )
}

function InstanceNotice({ icon: Icon, title, description, children }: { icon: LucideIcon; title: string; description: string; children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center px-4 py-12">
      <div className="max-w-xl space-y-4 text-center">
        <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-muted">
          <Icon className="size-7 text-muted-foreground" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </div>
  )
}

export function InstanceNotFound({ instanceId, instances }: { instanceId: string; instances: InstanceResponse[] }) {
  const { t } = useTranslation("torrents")
  const activeInstances = instances.filter((instance) => instance.isActive)

  return (
    <InstanceNotice
      icon={SearchX}
      title={t("routes.instanceTorrents.instanceNotFound")}
      description={t("routes.instanceTorrents.instanceNotFoundDescription", { id: instanceId })}
    >
      <Button asChild size="sm">
        <Link to="/settings" search={{ tab: "instances" }}>{t("routes.instanceTorrents.openInstanceSettings")}</Link>
      </Button>
      {activeInstances.length > 0 && (
        <nav aria-label={t("routes.instanceTorrents.otherInstances")} className="space-y-2 pt-2">
          <p className="text-sm text-muted-foreground">{t("routes.instanceTorrents.otherInstances")}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {activeInstances.map((instance) => (
              <Button key={instance.id} asChild variant="outline" size="sm">
                <Link to="/instances/$instanceId" params={{ instanceId: String(instance.id) }}>
                  <span className="max-w-48 truncate">{instance.name}</span>
                </Link>
              </Button>
            ))}
          </div>
        </nav>
      )}
    </InstanceNotice>
  )
}

export function InstanceDisabledNotice({ instanceId, instanceName }: { instanceId: number; instanceName: string }) {
  const { t } = useTranslation(["torrents", "common", "instances"])
  const { setInstanceStatus } = useInstances()
  usePageTitle({ detail: instanceName })

  const enable = () => {
    setInstanceStatus({ id: instanceId, isActive: true }, {
      onError: (error) => {
        toast.error(t("card.toast.statusUpdateFailedTitle", { ns: "instances" }), { description: formatErrorMessage(error.message) })
      },
    })
  }

  return (
    <InstanceNotice
      icon={Power}
      title={t("routes.instanceTorrents.instanceDisabled")}
      description={t("routes.instanceTorrents.instanceDisabledDescription", { name: instanceName })}
    >
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={enable} size="sm">
          <Power aria-hidden="true" />
          {t("routes.instanceTorrents.enableInstance", { name: instanceName })}
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link to="/settings" search={{ tab: "instances" }}>{t("nav.manageInstances", { ns: "common" })}</Link>
        </Button>
      </div>
    </InstanceNotice>
  )
}
