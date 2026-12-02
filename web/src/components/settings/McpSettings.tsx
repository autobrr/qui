/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Facts } from "@/components/kit/Facts"
import { Section } from "@/components/kit/Section"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { CopyButton } from "@/components/ui/copy-button"
import { api } from "@/lib/api"
import { withBasePath } from "@/lib/base-url"
import { MCP_API_KEY_PLACEHOLDER, mcpClientConfigs } from "@/lib/mcp-client-configs"
import type { ApplicationInfo, McpSettings as McpSettingsValues } from "@/types"

const MCP_SETTINGS_KEY = ["mcp-settings"] as const

interface McpSettingsProps {
  authMode?: ApplicationInfo["authMode"]
  onOpenApiKeys: () => void
}

export function McpSettings({ authMode, onOpenApiKeys }: McpSettingsProps) {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: MCP_SETTINGS_KEY, queryFn: () => api.getMcpSettings() })
  const mutation = useMutation({
    mutationFn: (settings: McpSettingsValues) => api.updateMcpSettings(settings),
    onSuccess: async (settings) => {
      await queryClient.cancelQueries({ queryKey: MCP_SETTINGS_KEY })
      queryClient.setQueryData(MCP_SETTINGS_KEY, settings)
      toast.success(t(settings.enabled ? "mcp.toasts.on" : "mcp.toasts.off"))
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t("mcp.toasts.saveFailed"))
    },
  })

  const settings = query.data
  const address = `${window.location.origin}${withBasePath("api/mcp")}`
  const keyNeeded = authMode !== "disabled"
  const clients = mcpClientConfigs(address, keyNeeded)
  const apiKeysLink = (
    <a
      href={withBasePath("settings?tab=api")}
      className="underline underline-offset-2"
      onClick={(event) => {
        event.preventDefault()
        onOpenApiKeys()
      }}
    />
  )

  return (
    <>
      <Section title={t("mcp.cardTitle")} description={t("mcp.cardDescription")} queries={[query]}>
        {settings && (
          <>
            <SwitchRow
              label={t("mcp.enabled.label")}
              description={t(settings.enabled ? "mcp.enabled.onDescription" : "mcp.enabled.offDescription")}
              checked={settings.enabled}
              disabled={mutation.isPending}
              onCheckedChange={(enabled) => mutation.mutate({ ...settings, enabled })}
            />
            <Facts
              items={[
                { label: t("mcp.address.label"), value: address, mono: true, copy: address, hint: keyNeeded ? undefined : t("mcp.header.noKey") },
                ...(keyNeeded ? [{ label: t("mcp.header.label"), value: "X-API-Key", mono: true, hint: <Trans t={t} i18nKey="mcp.header.hint" components={{ keys: apiKeysLink }} /> }] : []),
              ]}
            />
          </>
        )}
      </Section>

      <Section title={t("mcp.clients.title")} description={keyNeeded ? t("mcp.clients.description", { placeholder: MCP_API_KEY_PLACEHOLDER }) : t("mcp.clients.descriptionNoKey")}>
        {clients.map((client) => (
          <ClientConfig key={client.nameKey} name={t(client.nameKey)} where={t(client.whereKey, { file: client.file })} config={client.config} />
        ))}
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{t("mcp.clients.other.name")}</p>
          <p className="text-xs text-muted-foreground">{t(keyNeeded ? "mcp.clients.other.value" : "mcp.clients.other.valueNoKey")}</p>
        </div>
      </Section>
    </>
  )
}

function ClientConfig({ name, where, config }: { name: string; where: string; config: string }) {
  return (
    <div className="space-y-2">
      <div className="space-y-0.5">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{where}</p>
      </div>
      <div className="flex items-start gap-1 rounded-md border bg-muted/30 py-1 pr-1 pl-3">
        <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-13">{config}</pre>
        <CopyButton value={config} label={name} className="size-8 shrink-0 max-sm:size-10" iconClassName="size-4" />
      </div>
    </div>
  )
}
