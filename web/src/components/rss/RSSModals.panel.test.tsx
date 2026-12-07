/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { stubPhone } from "@/test/stubPhone"

const mocks = vi.hoisted(() => ({
  addFeed: { isPending: false, mutateAsync: vi.fn() },
  translation: { t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock("@/hooks/useRSS", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useRSS")>(),
  useAddRSSFeed: () => mocks.addFeed,
}))

import { AddFeedDialog } from "./FeedAddDialogs"

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

afterEach(() => {
  mocks.addFeed.isPending = false
  vi.clearAllMocks()
})

describe("AddFeedDialog pending lock", () => {
  it("stays open on Escape while adding a feed", async () => {
    stubPhone("desktop")
    mocks.addFeed.isPending = true
    const onOpenChange = vi.fn()
    render(<AddFeedDialog instanceId={1} open onOpenChange={onOpenChange} feedsData={undefined} />, { wrapper: wrapper() })

    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
