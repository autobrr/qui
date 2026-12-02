/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { MCP_API_KEY_PLACEHOLDER, mcpClientConfigs } from "@/lib/mcp-client-configs"

const address = "https://qui.example.test/qui/api/mcp"

function configOf(nameKey: string, keyNeeded: boolean) {
  const client = mcpClientConfigs(address, keyNeeded).find((entry) => entry.nameKey === nameKey)
  if (!client) throw new Error(`no config for ${nameKey}`)
  return client.config
}

describe("mcpClientConfigs", () => {
  it("gives each client the address and the API key header", () => {
    expect(configOf("mcp.clients.claudeCode.name", true)).toBe(
      `claude mcp add --transport http qui \\\n  '${address}' \\\n  --header "X-API-Key: ${MCP_API_KEY_PLACEHOLDER}"`
    )
    expect(configOf("mcp.clients.codex.name", true)).toBe(
      `[mcp_servers.qui]\nurl = "${address}"\nhttp_headers = { "X-API-Key" = "${MCP_API_KEY_PLACEHOLDER}" }`
    )
    expect(JSON.parse(configOf("mcp.clients.cursor.name", true))).toEqual({
      mcpServers: { qui: { url: address, headers: { "X-API-Key": MCP_API_KEY_PLACEHOLDER } } },
    })
    expect(JSON.parse(configOf("mcp.clients.vsCode.name", true))).toEqual({
      servers: { qui: { type: "http", url: address, headers: { "X-API-Key": MCP_API_KEY_PLACEHOLDER } } },
    })
  })

  it("keeps an address with shell characters in one argument of the Claude Code command", () => {
    const odd = "https://qui.example.test/a&b c/it's/api/mcp"
    const claude = mcpClientConfigs(odd, false).find((entry) => entry.nameKey === "mcp.clients.claudeCode.name")
    expect(claude?.config).toBe("claude mcp add --transport http qui \\\n  'https://qui.example.test/a&b c/it'\\''s/api/mcp'")
  })

  it("sends no header when authentication is disabled", () => {
    for (const client of mcpClientConfigs(address, false)) {
      expect(client.config).toContain(address)
      expect(client.config).not.toContain("X-API-Key")
    }
  })
})
