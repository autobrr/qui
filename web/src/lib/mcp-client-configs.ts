/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: settings

export const MCP_API_KEY_PLACEHOLDER = "YOUR_API_KEY"

export interface McpClientConfig {
  nameKey: "mcp.clients.claudeCode.name" | "mcp.clients.codex.name" | "mcp.clients.cursor.name" | "mcp.clients.vsCode.name"
  whereKey: "mcp.clients.runInTerminal" | "mcp.clients.addToFile"
  file?: string
  config: string
}

export function mcpClientConfigs(address: string, keyNeeded: boolean): McpClientConfig[] {
  const headers = keyNeeded ? { "X-API-Key": MCP_API_KEY_PLACEHOLDER } : undefined
  const json = (value: unknown) => JSON.stringify(value, null, 2)
  return [
    {
      nameKey: "mcp.clients.claudeCode.name",
      whereKey: "mcp.clients.runInTerminal",
      config: [
        "claude mcp add --transport http qui",
        shellQuote(address),
        ...(keyNeeded ? [`--header "X-API-Key: ${MCP_API_KEY_PLACEHOLDER}"`] : []),
      ].join(" \\\n  "),
    },
    {
      nameKey: "mcp.clients.codex.name",
      whereKey: "mcp.clients.addToFile",
      file: "~/.codex/config.toml",
      config: [
        "[mcp_servers.qui]",
        `url = ${JSON.stringify(address)}`,
        ...(keyNeeded ? [`http_headers = { "X-API-Key" = "${MCP_API_KEY_PLACEHOLDER}" }`] : []),
      ].join("\n"),
    },
    {
      nameKey: "mcp.clients.cursor.name",
      whereKey: "mcp.clients.addToFile",
      file: "~/.cursor/mcp.json",
      config: json({ mcpServers: { qui: { url: address, headers } } }),
    },
    {
      nameKey: "mcp.clients.vsCode.name",
      whereKey: "mcp.clients.addToFile",
      file: ".vscode/mcp.json",
      config: json({ servers: { qui: { type: "http", url: address, headers } } }),
    },
  ]
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}
