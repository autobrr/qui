/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import type { RSSArticle } from "@/types"
import { ArticleRow } from "./ArticleRow"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } }),
}))

const title = "Example.Show.S01E02.1080p.WEB.h264-GROUP"

function renderRow(article: Partial<RSSArticle>) {
  render(
    <TooltipProvider>
      <ArticleRow
        article={{ id: "a", date: "", title, isRead: false, ...article }}
        formatDate={() => "date"}
        onMarkAsRead={vi.fn()}
        onDownload={vi.fn()}
      />
    </TooltipProvider>
  )
  return screen.getByRole("button", { name: new RegExp(title.replaceAll(".", "\\.")) })
}

describe("ArticleRow", () => {
  it.each([
    { name: "no description and no author", article: {} },
    { name: "a description", article: { description: "Notes" } },
  ])("opens on a tap of the title with $name, and shows the whole title", ({ article }) => {
    const row = renderRow(article)
    expect(row.getAttribute("aria-expanded")).toBe("false")

    fireEvent.click(row)

    expect(row.getAttribute("aria-expanded")).toBe("true")
    expect(row.querySelector("[data-slot='truncated-text']")).toBeNull()
    expect(row.textContent).toContain(title)
  })
})
