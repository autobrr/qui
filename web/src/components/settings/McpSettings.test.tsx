/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { McpSettings } from "@/components/settings/McpSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import { server } from "@/test/msw/server"
import type { McpSettings as McpSettingsValues } from "@/types"

const i18n = vi.hoisted(() => ({
  t: (key: string) => key,
  i18n: { language: "en", resolvedLanguage: "en" },
}))
vi.mock("react-i18next", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-i18next")>()), useTranslation: () => i18n }))

let stored: McpSettingsValues
let saves: unknown[]

beforeEach(() => {
  stored = { enabled: false, allowDeletes: false }
  saves = []
  server.use(http.get("*/api/mcp-settings", () => HttpResponse.json(stored)))
})

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <McpSettings authMode="builtin" onOpenApiKeys={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

const endpointSwitch = () => screen.getAllByRole("switch")[0]

describe("McpSettings", () => {
  it("flips the endpoint switch at once, marks it busy, ignores a second click, and rolls back on a failure", async () => {
    const toastError = vi.spyOn(toast, "error")
    let fail = () => {}
    const failed = new Promise<void>((resolve) => {
      fail = resolve
    })
    server.use(http.put("*/api/mcp-settings", async ({ request }) => {
      saves.push(await request.json())
      await failed
      return HttpResponse.json({ error: "database is locked" }, { status: 500 })
    }))
    renderSettings()
    await screen.findAllByRole("switch")

    fireEvent.click(endpointSwitch())

    await waitFor(() => expect(endpointSwitch().getAttribute("aria-checked")).toBe("true"))
    expect(endpointSwitch().getAttribute("aria-busy")).toBe("true")
    expect(endpointSwitch().hasAttribute("disabled")).toBe(false)
    fireEvent.click(endpointSwitch())
    expect(endpointSwitch().getAttribute("aria-checked")).toBe("true")

    fail()
    await waitFor(() => expect(endpointSwitch().getAttribute("aria-checked")).toBe("false"))
    expect(endpointSwitch().getAttribute("aria-busy")).toBeNull()
    expect(saves).toEqual([{ enabled: true }])
    expect(toastError).toHaveBeenCalledWith("database is locked")
  })
})
