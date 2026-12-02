/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Field } from "@/components/kit/Field"
import { Section } from "@/components/kit/Section"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api } from "@/lib/api"
import type { UpdateChannel, UpdateChannelSettings as Settings } from "@/types"

const UPDATE_CHANNEL_QUERY_KEY = ["update-channel"] as const

const CHANNELS = [
  { value: "stable", labelKey: "application.channel.stable" },
  { value: "nightly", labelKey: "application.channel.nightly" },
] as const satisfies readonly { value: UpdateChannel; labelKey: string }[]

function isUpdateChannel(value: string): value is UpdateChannel {
  return CHANNELS.some((channel) => channel.value === value)
}

export function UpdateChannelSettings() {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const [confirmNightly, setConfirmNightly] = useState(false)
  const channelQuery = useQuery({
    queryKey: UPDATE_CHANNEL_QUERY_KEY,
    queryFn: () => api.getUpdateChannel(),
  })
  const mutation = useMutation({
    mutationFn: (channel: UpdateChannel) => api.setUpdateChannel(channel),
    onSuccess: async (settings) => {
      queryClient.setQueryData<Settings>(UPDATE_CHANNEL_QUERY_KEY, settings)
      await Promise.all([
        queryClient.resetQueries({ queryKey: ["latest-version"] }),
        queryClient.resetQueries({ queryKey: ["whats-new"] }),
      ])
      toast.success(t("application.channel.saved"))
    },
    onError: (error) => {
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
          description={stuckOnNightly ? t("application.channel.stableOnNightlyBuild") : undefined}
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
        description={t("application.channel.confirmNightlyDescription")}
        confirmLabel={t("application.channel.confirmNightly")}
        onConfirm={() => mutation.mutateAsync("nightly")}
      />
    </Section>
  )
}
