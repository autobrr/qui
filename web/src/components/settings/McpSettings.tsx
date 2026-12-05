/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query"
import { ExternalLink } from "lucide-react"
import { useState } from "react"
import { Trans, useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Facts } from "@/components/kit/Facts"
import { OptionTabs } from "@/components/kit/OptionTabs"
import { Section } from "@/components/kit/Section"
import { SwitchRow } from "@/components/kit/SwitchRow"
import { mcpSettingsQuery } from "@/components/settings/tab-queries"
import { Button } from "@/components/ui/button"
import { CodeBlock } from "@/components/ui/code-block"
import { api } from "@/lib/api"
import { withBasePath } from "@/lib/base-url"
import { patchCache } from "@/lib/optimistic"
import { MCP_API_KEY_PLACEHOLDER, MCP_CLIENT_IDS, mcpClientConfigs, type McpClientConfig, type McpClientId } from "@/lib/mcp-client-configs"
import type { ApplicationInfo, McpSettings as McpSettingsValues } from "@/types"

const MCP_SETTINGS_KEY = mcpSettingsQuery.queryKey
const MCP_SAVE_KEY = ["mcp-settings", "save"] as const
const MCP_DOCS_URL = "https://getqui.com/docs/features/mcp"

interface McpSettingsProps {
  authMode?: ApplicationInfo["authMode"]
  onOpenApiKeys: () => void
}

export function McpSettings({ authMode, onOpenApiKeys }: McpSettingsProps) {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const [shown, setShown] = useState<McpClientId>(MCP_CLIENT_IDS[0])
  const query = useQuery(mcpSettingsQuery)
  const mutation = useMutation({
    mutationKey: MCP_SAVE_KEY,
    mutationFn: (change: Partial<McpSettingsValues>) => api.updateMcpSettings(change),
    onMutate: (change) => patchCache<McpSettingsValues>(queryClient, MCP_SETTINGS_KEY, (old) => ({ ...old, ...change })),
    onError: (error, _change, rollback) => {
      rollback?.()
      toast.error(error instanceof Error ? error.message : t("mcp.toasts.saveFailed"))
    },
    onSettled: () => queryClient.isMutating({ mutationKey: MCP_SAVE_KEY }) === 1 ? queryClient.invalidateQueries({ queryKey: MCP_SETTINGS_KEY, exact: true }) : undefined,
  })
  const pendingChanges = useMutationState({ filters: { mutationKey: MCP_SAVE_KEY, status: "pending" }, select: (entry) => entry.state.variables })
  const saving = (field: string) => pendingChanges.some((pending) => typeof pending === "object" && pending !== null && field in pending)
  const save = (change: Partial<McpSettingsValues>) => {
    if (!Object.keys(change).some(saving)) mutation.mutate(change)
  }

  const settings = query.data
  const address = `${window.location.origin}${withBasePath("api/mcp")}`
  const keyNeeded = authMode !== "disabled"
  const clients = mcpClientConfigs(address, keyNeeded)
  const client = clients.find((entry) => entry.id === shown)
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
      <Section
        title={t("mcp.cardTitle")}
        description={t("mcp.cardDescription")}
        queries={[query]}
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href={MCP_DOCS_URL} target="_blank" rel="noopener noreferrer">
              {t("common:nav.docs")}
              <ExternalLink />
            </a>
          </Button>
        }
      >
        {settings && (
          <>
            <SwitchRow
              label={t("mcp.enabled.label")}
              description={t(settings.enabled ? "mcp.enabled.onDescription" : "mcp.enabled.offDescription")}
              checked={settings.enabled}
              pending={saving("enabled")}
              onCheckedChange={(enabled) => save({ enabled })}
            />
            <SwitchRow
              label={t("mcp.allowDeletes.label")}
              description={t(!settings.enabled ? "mcp.allowDeletes.needsEndpoint" : settings.allowDeletes ? "mcp.allowDeletes.onDescription" : "mcp.allowDeletes.offDescription")}
              checked={settings.allowDeletes}
              disabled={!settings.enabled}
              pending={saving("allowDeletes")}
              onCheckedChange={(allowDeletes) => save({ allowDeletes })}
            />
            <Facts
              items={[
                { label: t("mcp.address.label"), value: address, mono: true, copy: address, copyShown: true, hint: keyNeeded ? undefined : t("mcp.header.noKey") },
                ...(keyNeeded ? [{ label: t("mcp.header.label"), value: "X-API-Key", mono: true, hint: <Trans t={t} i18nKey="mcp.header.hint" components={{ keys: apiKeysLink }} /> }] : []),
              ]}
            />
          </>
        )}
      </Section>

      <Section
        title={t("mcp.clients.title")}
        description={settings && t(settings.enabled ? "mcp.clients.description" : "mcp.clients.descriptionOff")}
        queries={[query]}
        footer={t(keyNeeded ? "mcp.clients.other.value" : "mcp.clients.other.valueNoKey")}
      >
        <div className="space-y-4">
          <OptionTabs
            value={shown}
            onValueChange={setShown}
            label={t("mcp.clients.pick")}
            options={clients.map((entry) => ({ value: entry.id, label: t(entry.nameKey) }))}
          />
          {client && <ClientSetup client={client} keyNeeded={keyNeeded} />}
        </div>
      </Section>
    </>
  )
}

function ClientSetup({ client, keyNeeded }: { client: McpClientConfig; keyNeeded: boolean }) {
  const { t } = useTranslation("settings")
  const name = t(client.nameKey)
  const unbroken = name.replaceAll(" ", "\u00a0")
  const values = { file: client.file, placeholder: MCP_API_KEY_PLACEHOLDER, variable: client.variable, client: unbroken }
  const stepKey = client.variable ? "mcp.clients.addToFileWithVariable" : client.file ? (keyNeeded ? "mcp.clients.addToFileWithKey" : "mcp.clients.addToFile") : (keyNeeded ? "mcp.clients.runWithKey" : "mcp.clients.run")
  return (
    <>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        <Trans t={t} i18nKey={stepKey} values={values} components={{ mono: <code className="font-mono text-13 text-foreground" /> }} />
        {client.minVersion && <>{" "}{t("mcp.clients.needsVersion", { client: unbroken, version: client.minVersion })}</>}
      </p>
      <CodeBlock code={client.config} language={client.language} label={name} />
    </>
  )
}
