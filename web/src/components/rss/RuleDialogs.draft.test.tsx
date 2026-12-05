/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { AddFolderDialog } from "./FeedAddDialogs"
import { AddRuleDialog } from "./RuleDialogs"

const mocks = vi.hoisted(() => ({
  saves: new Array<{ resolve: () => void; reject: (error: Error) => void }>(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  const held = () => new Promise<void>((resolve, reject) => mocks.saves.push({ resolve, reject }))
  return { ...actual, api: { ...actual.api, setRSSRule: held, addRSSFolder: held } }
})

function Harness({ dialog }: { dialog: "rule" | "folder" }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>open again</button>
      {dialog === "rule"
        ? <AddRuleDialog instanceId={1} open={open} onOpenChange={setOpen} feedsData={undefined} categories={{}} tags={[]} />
        : <AddFolderDialog instanceId={1} open={open} onOpenChange={setOpen} />}
    </>
  )
}

function renderDialog(dialog: "rule" | "folder") {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <Harness dialog={dialog} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(() => {
  mocks.saves.length = 0
})

describe("the Add dialogs of the RSS page", () => {
  it.each([
    { dialog: "rule" as const, label: "addRuleDialog.ruleName", submit: "addRuleDialog.createRule" },
    { dialog: "folder" as const, label: "addFolderDialog.folderPath", submit: "addFolderDialog.createFolder" },
  ])("keep the $dialog that is being typed when the save of the one before it answers", async ({ dialog, label, submit }) => {
    const client = renderDialog(dialog)
    type(label, "First")
    click(submit)
    await waitFor(() => expect(mocks.saves).toHaveLength(1))
    click("open again")
    type(label, "Second")

    mocks.saves[0].resolve()
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(field(label).value).toBe("Second")
  })

  it("open empty for the next rule while a save waits, and put the typed rule back when that save fails", async () => {
    const client = renderDialog("rule")
    type("addRuleDialog.ruleName", "First")
    click("addRuleDialog.createRule")
    await waitFor(() => expect(mocks.saves).toHaveLength(1))
    click("open again")
    expect(field("addRuleDialog.ruleName").value).toBe("")
    click("addRuleDialog.cancel")

    mocks.saves[0].reject(new Error("qBittorrent refused the rule"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect((await screen.findByLabelText<HTMLInputElement>("addRuleDialog.ruleName")).value).toBe("First")
  })
})
