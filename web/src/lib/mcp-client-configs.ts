/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: settings

export const MCP_API_KEY_PLACEHOLDER = "YOUR_API_KEY"
export const MCP_API_KEY_VARIABLE = "QUI_API_KEY"

export const MCP_CLIENT_IDS = ["claudeCode", "codex", "grokBuild", "vsCode", "t3Code"] as const
export type McpClientId = typeof MCP_CLIENT_IDS[number]

export interface McpClientConfig {
  id: McpClientId
  nameKey: `mcp.clients.${McpClientId}.name`
  language: "json" | "shell" | "toml"
  file?: string
  variable?: string
  minVersion?: string
  config: string
}

export function mcpClientConfigs(address: string, keyNeeded: boolean): McpClientConfig[] {
  const headers = (key: string) => (keyNeeded ? { "X-API-Key": key } : undefined)
  const json = (value: unknown) => JSON.stringify(value, null, 2)
  const variable = keyNeeded ? MCP_API_KEY_VARIABLE : undefined
  const variableReference = `\${${MCP_API_KEY_VARIABLE}}`
  return [
    {
      id: "claudeCode",
      nameKey: "mcp.clients.claudeCode.name",
      language: "shell",
      config: [
        "claude mcp add --transport http qui",
        shellQuote(address),
        ...(keyNeeded ? [`--header "X-API-Key: ${MCP_API_KEY_PLACEHOLDER}"`] : []),
      ].join(" \\\n  "),
    },
    {
      id: "codex",
      nameKey: "mcp.clients.codex.name",
      language: "toml",
      file: "~/.codex/config.toml",
      config: [
        "[mcp_servers.qui]",
        `url = ${JSON.stringify(address)}`,
        ...(keyNeeded ? [`http_headers = { "X-API-Key" = "${MCP_API_KEY_PLACEHOLDER}" }`] : []),
      ].join("\n"),
    },
    {
      id: "grokBuild",
      nameKey: "mcp.clients.grokBuild.name",
      language: "json",
      file: "~/.cursor/mcp.json",
      config: json({ mcpServers: { qui: { url: address, headers: headers(MCP_API_KEY_PLACEHOLDER) } } }),
    },
    {
      id: "vsCode",
      nameKey: "mcp.clients.vsCode.name",
      language: "json",
      file: "~/.copilot/mcp-config.json",
      variable,
      config: json({ mcpServers: { qui: { type: "http", url: address, headers: headers(variableReference), tools: ["*"] } } }),
    },
    {
      id: "t3Code",
      nameKey: "mcp.clients.t3Code.name",
      language: "json",
      file: "~/.t3/userdata/settings.json",
      variable,
      minVersion: "0.1.14",
      config: json({ mcpServers: { qui: { url: address, headers: headers(variableReference) } } }),
    },
  ]
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}
