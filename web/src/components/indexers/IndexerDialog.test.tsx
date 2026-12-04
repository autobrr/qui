/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { IndexerDialog } from "@/components/indexers/IndexerDialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { TorznabIndexer } from "@/types"

vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: "div" }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const INDEXER: TorznabIndexer = {
  id: 1, name: "Example indexer", base_url: "http://127.0.0.1:9117", indexer_id: "example", backend: "jackett", enabled: true, priority: 0, timeout_seconds: 30,
  capabilities: [], categories: [], last_test_status: "", created_at: "", updated_at: "",
}

function renderDialog(indexer: TorznabIndexer | null, onSave = vi.fn(), pending = false) {
  render(
    <TooltipProvider>
      <IndexerDialog open onOpenChange={() => {}} indexer={indexer} pending={pending} onSave={onSave} />
    </TooltipProvider>
  )
  return onSave
}

const advanced = () => screen.getByRole("button", { name: "indexers.dialog.advanced" })

describe("IndexerDialog", () => {
  it("asks a new indexer only for the fields it needs, and keeps the rest behind Advanced", () => {
    renderDialog(null)

    expect(screen.getByLabelText("indexers.dialog.labels.apiKey")).toBeTruthy()
    expect(screen.queryByLabelText("indexers.dialog.labels.priority")).toBeNull()
    expect(advanced().getAttribute("aria-expanded")).toBe("false")

    fireEvent.click(advanced())
    expect(screen.getByLabelText("indexers.dialog.labels.priority")).toBeTruthy()
    expect(screen.queryByRole("switch", { name: "indexers.dialog.labels.enabled" })).toBeNull()
  })

  it("names the call to the indexer on Save while an enabled indexer saves", () => {
    renderDialog({ ...INDEXER }, vi.fn(), true)

    expect(screen.getByRole("button", { name: "indexers.dialog.buttons.contacting" })).toBeTruthy()
  })

  it("keeps the plain Save label while a disabled indexer saves", () => {
    renderDialog({ ...INDEXER, enabled: false }, vi.fn(), true)

    expect(screen.getByRole("button", { name: "indexers.dialog.buttons.save" })).toBeTruthy()
  })

  it("opens Advanced on its own for an indexer with a value other than the default", () => {
    renderDialog({ ...INDEXER, priority: 5 })

    expect(advanced().getAttribute("aria-expanded")).toBe("true")
    expect((screen.getByLabelText<HTMLInputElement>("indexers.dialog.labels.priority")).value).toBe("5")
  })

  it("opens Advanced and focuses the field when a check fails inside it", () => {
    const onSave = renderDialog({ ...INDEXER })
    expect(advanced().getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(advanced())
    fireEvent.change(screen.getByLabelText("indexers.dialog.labels.timeout"), { target: { value: "500" } })
    fireEvent.click(advanced())
    expect(screen.queryByLabelText("indexers.dialog.labels.timeout")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "indexers.dialog.buttons.save" }))

    expect(onSave).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByLabelText("indexers.dialog.labels.timeout"))
    expect(screen.getByText("indexers.dialog.validation.timeoutInvalid")).toBeTruthy()
  })
})
