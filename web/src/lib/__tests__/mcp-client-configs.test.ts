/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { MCP_API_KEY_PLACEHOLDER, MCP_CLIENT_IDS, mcpClientConfigs, type McpClientId } from "@/lib/mcp-client-configs"

const address = "https://qui.example.test/qui/api/mcp"

function clientOf(id: McpClientId, keyNeeded: boolean) {
  const client = mcpClientConfigs(address, keyNeeded).find((entry) => entry.id === id)
  if (!client) throw new Error(`no config for ${id}`)
  return client
}

const configOf = (id: McpClientId, keyNeeded: boolean) => clientOf(id, keyNeeded).config

describe("mcpClientConfigs", () => {
  it("gives each client the address and the API key header", () => {
    expect(configOf("claudeCode", true)).toBe(
      `claude mcp add --transport http qui \\\n  '${address}' \\\n  --header "X-API-Key: ${MCP_API_KEY_PLACEHOLDER}"`
    )
    expect(configOf("codex", true)).toBe(
      `[mcp_servers.qui]\nurl = "${address}"\nhttp_headers = { "X-API-Key" = "${MCP_API_KEY_PLACEHOLDER}" }`
    )
    expect(JSON.parse(configOf("grokBuild", true))).toEqual({
      mcpServers: { qui: { url: address, headers: { "X-API-Key": MCP_API_KEY_PLACEHOLDER } } },
    })
  })

  it("keeps an address with shell characters in one argument of the Claude Code command", () => {
    const odd = "https://qui.example.test/a&b c/it's/api/mcp"
    const claude = mcpClientConfigs(odd, false).find((entry) => entry.id === "claudeCode")
    expect(claude?.config).toBe("claude mcp add --transport http qui \\\n  'https://qui.example.test/a&b c/it'\\''s/api/mcp'")
  })

  it("lists the clients in the order of the picker, each with the file or the terminal that takes its setup", () => {
    const clients = mcpClientConfigs(address, true)
    expect(clients.map((client) => client.id)).toEqual([...MCP_CLIENT_IDS])
    expect(clients.map((client) => [client.id, client.language, client.file])).toEqual([
      ["claudeCode", "shell", undefined],
      ["codex", "toml", "~/.codex/config.toml"],
      ["grokBuild", "json", "~/.cursor/mcp.json"],
      ["vsCode", "json", "~/.copilot/mcp-config.json"],
      ["t3Code", "json", "~/.t3/userdata/settings.json"],
    ])
  })

  it("keeps the API key out of the VS Code and T3 Code files, and names the environment variable that holds it", () => {
    const reference = { "X-API-Key": "${QUI_API_KEY}" }
    const vsCode = clientOf("vsCode", true)
    expect(JSON.parse(vsCode.config)).toEqual({ mcpServers: { qui: { type: "http", url: address, headers: reference, tools: ["*"] } } })
    const t3Code = clientOf("t3Code", true)
    expect(JSON.parse(t3Code.config)).toEqual({ mcpServers: { qui: { url: address, headers: reference } } })
    for (const client of [vsCode, t3Code]) {
      expect(client.variable).toBe("QUI_API_KEY")
      expect(client.config).not.toContain(MCP_API_KEY_PLACEHOLDER)
    }

    expect(JSON.parse(configOf("vsCode", false))).toEqual({ mcpServers: { qui: { type: "http", url: address, tools: ["*"] } } })
    expect(JSON.parse(configOf("t3Code", false))).toEqual({ mcpServers: { qui: { url: address } } })
    expect(clientOf("vsCode", false).variable).toBeUndefined()
    expect(clientOf("t3Code", false).variable).toBeUndefined()
    expect(clientOf("t3Code", false).minVersion).toBe("0.1.14")
  })

  it("sends no header when authentication is disabled", () => {
    for (const client of mcpClientConfigs(address, false)) {
      expect(client.config).toContain(address)
      expect(client.config).not.toContain("X-API-Key")
      expect(client.config).not.toContain("QUI_API_KEY")
    }
  })
})
