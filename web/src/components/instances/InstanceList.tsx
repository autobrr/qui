/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useQueryClient } from "@tanstack/react-query"
import { ArrowDown, ArrowUp, PlugZap, Shapes, Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { DeleteInstanceDialog } from "@/components/instances/DeleteInstanceDialog"
import { InstanceErrorDisplay } from "@/components/instances/InstanceErrorDisplay"
import { InstanceMarkIcon } from "@/components/instances/marks/InstanceMarkIcon"
import { RemoteAccessIndicator } from "@/components/instances/RemoteAccessIndicator"
import { warmInstancePreferences } from "@/components/instances/warmInstancePreferences"
import { ResourceList, type ResourceAction, type ResourceRow, type ResourceTone } from "@/components/kit/ResourceList"
import { usePendingIds } from "@/components/kit/use-pending-ids"
import { instanceStatusKey, instanceTestKey, useInstances, useInstancesChecking } from "@/hooks/useInstances"
import { useClientSettingsSettled } from "@/lib/client-settings"
import { formatErrorMessage } from "@/lib/format-error-message"
import { useIncognitoMode } from "@/lib/incognito"
import { instanceConnection, type InstanceConnection } from "@/lib/instances"
import type { InstanceResponse } from "@/types"

interface InstanceListProps {
  instances: readonly InstanceResponse[]
  onEdit: (instance: InstanceResponse) => void
  onChangeIcon: (instance: InstanceResponse) => void
  onAdd: () => void
}

const hasInstanceErrors = (instance: InstanceResponse, connection: InstanceConnection) =>
  instance.hasDecryptionError || (connection === "disconnected" && (instance.recentErrors?.length ?? 0) > 0)

const errorText = (error: unknown, fallback: string) => error instanceof Error ? formatErrorMessage(error.message) : fallback

const CONNECTION_TONE: Record<InstanceConnection, ResourceTone> = {
  off: "off",
  connecting: "warn",
  connected: "ok",
  disconnected: "error",
}

const CONNECTION_LABEL = {
  off: "card.status.disabled",
  connecting: "card.status.connecting",
  connected: "card.status.connected",
  disconnected: "card.status.disconnected",
} as const satisfies Record<InstanceConnection, string>

export function InstanceList({ instances, onEdit, onChangeIcon, onAdd }: InstanceListProps) {
  const { t } = useTranslation("instances")
  const queryClient = useQueryClient()
  const { testConnection, setInstanceStatus, reorderInstances, isReordering } = useInstances()
  const toggling = usePendingIds(instanceStatusKey)
  const testing = usePendingIds(instanceTestKey)
  const checking = useInstancesChecking()
  const [incognito] = useIncognitoMode()
  const marksSettled = useClientSettingsSettled()
  const [removal, setRemoval] = useState<{ instance: InstanceResponse; open: boolean; session: number } | null>(null)

  const edit = (instance: InstanceResponse) => {
    warmInstancePreferences(queryClient, instance.id)
    onEdit(instance)
  }

  const setActive = (instance: InstanceResponse, isActive: boolean) => {
    if (toggling.has(instance.id)) return
    setInstanceStatus({ id: instance.id, isActive }, {
      onError: (error) => {
        toast.error(t("card.toast.statusUpdateFailedTitle"), { description: errorText(error, t("card.toast.statusUpdateFailedDescription")) })
      },
    })
  }

  const reorder = (ordered: readonly InstanceResponse[]) => {
    reorderInstances(ordered.map((instance) => instance.id), {
      onError: (error) => toast.error(t("list.reorderFailed"), { description: error instanceof Error ? error.message : undefined }),
    })
  }

  const move = (index: number, direction: -1 | 1) => {
    const ordered = [...instances]
    const [moved] = ordered.splice(index, 1)
    ordered.splice(index + direction, 0, moved)
    reorder(ordered)
  }

  const row = (instance: InstanceResponse): ResourceRow => {
    const index = instances.indexOf(instance)
    const moves: ResourceAction[] = [
      ...(index > 0 ? [{ label: t("card.tooltips.moveUp"), icon: ArrowUp, disabled: isReordering, onSelect: () => move(index, -1) }] : []),
      ...(index < instances.length - 1 ? [{ label: t("card.tooltips.moveDown"), icon: ArrowDown, disabled: isReordering, onSelect: () => move(index, 1) }] : []),
    ]

    const connection = instanceConnection(instance, checking.has(instance.id))

    return {
      title: instance.name,
      icon: <InstanceMarkIcon instanceId={instance.id} problem={connection === "disconnected"} />,
      status: { tone: CONNECTION_TONE[connection], label: t(CONNECTION_LABEL[connection]) },
      meta: [
        <span key="host" className={incognito ? "select-none blur-sm" : undefined}>{instance.host}</span>,
        <RemoteAccessIndicator key="access" instance={instance} variant="fact" />,
        ...(instance.tlsSkipVerify ? [t("list.tlsSkipped")] : []),
      ],
      enabled: {
        checked: instance.isActive,
        onCheckedChange: (isActive) => setActive(instance, isActive),
      },
      onOpen: () => edit(instance),
      actions: [
        {
          label: t("card.actions.testConnection"),
          icon: PlugZap,
          disabled: !instance.isActive || toggling.has(instance.id),
          disabledReason: instance.isActive ? undefined : t("settings:instances.testDisabledReason"),
          pending: testing.has(instance.id),
          onSelect: () => testConnection(instance.id),
        },
        { label: t("card.actions.changeIcon"), icon: Shapes, disabled: !marksSettled, onSelect: () => onChangeIcon(instance) },
        {
          label: t("card.actions.delete"),
          icon: Trash2,
          destructive: true,
          onSelect: () => setRemoval((prev) => ({ instance, open: true, session: (prev?.session ?? 0) + 1 })),
        },
        ...moves,
      ],
      detail: hasInstanceErrors(instance, connection) ? <InstanceErrorDisplay instance={instance} onEdit={() => edit(instance)} /> : undefined,
    }
  }

  return (
    <>
      <ResourceList
        label={t("list.label")}
        items={instances}
        itemKey={(instance) => instance.id}
        row={row}
        sortable={{ handleLabel: t("list.dragToReorder"), disabled: isReordering, onMove: reorder }}
        empty={{ title: t("list.emptyTitle"), description: t("list.emptyDescription"), onAdd }}
      />
      {removal && (
        <DeleteInstanceDialog
          key={removal.session}
          instance={removal.instance}
          open={removal.open}
          onOpenChange={(open) => setRemoval((prev) => prev && { ...prev, open })}
        />
      )}
    </>
  )
}
