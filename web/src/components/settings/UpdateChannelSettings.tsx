/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Field } from "@/components/kit/Field"
import { Section } from "@/components/kit/Section"
import { updateChannelQuery } from "@/components/settings/tab-queries"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { databaseShrinkQuery } from "@/hooks/useDatabaseShrink"
import { api } from "@/lib/api"
import { patchCache } from "@/lib/optimistic"
import { formatBytes } from "@/lib/utils"
import type { UpdateChannel, UpdateChannelSettings as Settings } from "@/types"

const UPDATE_CHANNEL_QUERY_KEY = updateChannelQuery.queryKey
const ROLLBACK_DOCS_URL = "https://getqui.com/docs/getting-started/installation#roll-back-an-update"

const CHANNELS = [
  { value: "stable", labelKey: "application.channel.stable" },
  { value: "nightly", labelKey: "application.channel.nightly" },
] as const satisfies readonly { value: UpdateChannel; labelKey: string }[]

function isUpdateChannel(value: string): value is UpdateChannel {
  return CHANNELS.some((channel) => channel.value === value)
}

function confirmNightlyDescriptionKey(engine: string | undefined, copyFits: boolean) {
  if (engine === "sqlite") {
    return copyFits ? "application.channel.confirmNightlyDescriptionSqlite" : "application.channel.confirmNightlyDescriptionSqliteLowSpace"
  }
  if (engine === "postgres") {
    return "application.channel.confirmNightlyDescriptionPostgres"
  }
  return "application.channel.confirmNightlyDescription"
}

function StableOnNightlyBuildNote({ engine }: { engine: string | undefined }) {
  const { t } = useTranslation("settings")
  const docs = <a href={ROLLBACK_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" />
  if (engine === "sqlite") {
    return <Trans t={t} i18nKey="application.channel.stableOnNightlyBuildSqlite" components={{ docs }} />
  }
  if (engine === "postgres") {
    return <Trans t={t} i18nKey="application.channel.stableOnNightlyBuildPostgres" components={{ docs }} />
  }
  return t("application.channel.stableOnNightlyBuild")
}

export function UpdateChannelSettings() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const [confirmNightly, setConfirmNightly] = useState(false)
  const channelQuery = useQuery(updateChannelQuery)
  const engine = useQuery({ queryKey: ["application-info"], queryFn: () => api.getApplicationInfo() }).data?.database.engine
  const shrinkStatus = useQuery({ ...databaseShrinkQuery, enabled: confirmNightly && engine === "sqlite" }).data
  const copyFits = shrinkStatus?.preMigrationCopy.fits === true
  const lowSpace = engine === "sqlite" && shrinkStatus?.available === true && !copyFits
  const mutation = useMutation({
    mutationFn: (channel: UpdateChannel) => api.setUpdateChannel(channel),
    onMutate: (channel) => patchCache<Settings>(queryClient, UPDATE_CHANNEL_QUERY_KEY, (current) => ({ ...current, channel })),
    onSuccess: async (settings) => {
      queryClient.setQueryData<Settings>(UPDATE_CHANNEL_QUERY_KEY, settings)
      await Promise.all([
        queryClient.resetQueries({ queryKey: ["latest-version"] }),
        queryClient.resetQueries({ queryKey: ["whats-new"] }),
      ])
      toast.success(t("application.channel.saved"))
    },
    onError: (error, _channel, rollback) => {
      rollback?.()
      toast.error(error instanceof Error ? error.message : t("application.channel.saveFailed"))
    },
  })

  const settings = channelQuery.data
  const save = (value: string) => {
    if (!settings || !isUpdateChannel(value) || value === settings.channel) {
      return
    }
    if (value === "nightly") {
      setConfirmNightly(true)
      return
    }
    mutation.mutate(value)
  }
  const stuckOnNightly = settings?.channel === "stable" && settings.buildChannel === "nightly"

  return (
    <Section title={t("application.channel.title")} description={t("application.channel.description")} queries={[channelQuery]}>
      {settings && (
        <Field
          label={t("application.channel.label")}
          help={t("application.channel.help")}
          description={stuckOnNightly ? <StableOnNightlyBuildNote engine={engine} /> : undefined}
        >
          {(control) => (
            <Select value={settings.channel} disabled={mutation.isPending} onValueChange={save}>
              <SelectTrigger {...control} className="h-9 w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNELS.map((channel) => (
                  <SelectItem key={channel.value} value={channel.value}>
                    {t(channel.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      )}
      <ConfirmDialog
        open={confirmNightly}
        onOpenChange={setConfirmNightly}
        title={t("application.channel.confirmNightlyTitle")}
        description={t(confirmNightlyDescriptionKey(engine, copyFits))}
        confirmLabel={t("application.channel.confirmNightly")}
        onConfirm={() => mutation.mutateAsync("nightly")}
      >
        {lowSpace && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("application.channel.confirmNightlyLowSpace", { size: formatBytes(shrinkStatus.fileBytes), free: formatBytes(shrinkStatus.preMigrationCopy.freeBytes) })}
          </p>
        )}
      </ConfirmDialog>
    </Section>
  )
}
