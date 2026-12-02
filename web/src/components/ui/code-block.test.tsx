/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"

import { CodeBlock, type CodeLanguage } from "./code-block"

async function colored(code: string, language: CodeLanguage) {
  const { container } = render(<TooltipProvider><CodeBlock code={code} language={language} label="Setup" /></TooltipProvider>)
  await waitFor(() => expect(container.querySelector("pre span span")).toBeTruthy())
  const pre = container.querySelector("pre")
  expect(pre?.textContent).toBe(code)
  return [...(pre?.querySelectorAll("span span") ?? [])].map((span) => [span.textContent, span.className])
}

describe("CodeBlock", () => {
  it("shows the code as plain text first, and offers it to copy", () => {
    const { container } = render(<TooltipProvider><CodeBlock code={"{\n  \"a\": 1\n}"} language="json" label="Setup" /></TooltipProvider>)

    expect(container.querySelector("pre")?.textContent).toBe("{\n  \"a\": 1\n}")
    expect(screen.getByRole("button", { name: "Copy Setup" })).toBeTruthy()
    expect(screen.getByText("JSON")).toBeTruthy()
  })

  it("indents the rest of a line that wraps past the start of the line", () => {
    const { container } = render(<TooltipProvider><CodeBlock code={"{\n    \"a\": 1\n}"} language="json" label="Setup" /></TooltipProvider>)

    const lines = [...container.querySelectorAll<HTMLElement>("pre > span")]
    expect(lines.map((line) => [line.style.paddingLeft, line.style.textIndent])).toEqual([["2ch", "-2ch"], ["6ch", "-6ch"], ["2ch", "-2ch"]])
  })

  it("colors the names, strings, and numbers of JSON as the JSON editor does", async () => {
    expect(await colored("{\n  \"url\": \"https://qui.example.test\",\n  \"port\": 7476,\n  \"on\": true\n}", "json")).toEqual([
      ["\"url\"", "text-foreground"],
      ["\"https://qui.example.test\"", "text-chart-text-2"],
      ["\"port\"", "text-foreground"],
      ["7476", "text-chart-text-3"],
      ["\"on\"", "text-foreground"],
      ["true", "text-chart-text-3"],
    ])
  })

  it("colors the table, the keys, and the strings of TOML", async () => {
    expect(await colored("[mcp_servers.qui]\nurl = \"https://qui.example.test\"\nhttp_headers = { \"X-API-Key\" = \"KEY\" }", "toml")).toEqual([
      ["[mcp_servers.qui]", "text-chart-text-1"],
      ["url", "text-foreground"],
      ["\"https://qui.example.test\"", "text-chart-text-2"],
      ["http_headers", "text-foreground"],
      ["\"X-API-Key\"", "text-foreground"],
      ["\"KEY\"", "text-chart-text-2"],
    ])
  })

  it("colors the quoted arguments of a shell command, and keeps a quote inside an argument", async () => {
    expect(await colored("claude mcp add --transport http qui \\\n  'https://qui.example.test/it'\\''s' \\\n  --header \"X-API-Key: KEY\"", "shell")).toEqual([
      ["'https://qui.example.test/it'", "text-chart-text-2"],
      ["'s'", "text-chart-text-2"],
      ["\"X-API-Key: KEY\"", "text-chart-text-2"],
    ])
  })
})
