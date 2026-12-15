/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { _resetProblemReportDraftForTests } from "@/components/problem-reports/draft"
import type { ReportImageType } from "@/components/problem-reports/image"
import { closeProblemReport, openProblemReport } from "@/components/problem-reports/open"
import { ProblemReportDialogRoot } from "@/components/problem-reports/ProblemReportDialog"
import { useReportImage } from "@/components/problem-reports/report-image"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { api, APIError } from "@/lib/api"
import { _resetClientSettingsForTests, markClientSettingsUnavailable } from "@/lib/client-settings"
import { BRRBIN_URL, sentReportList } from "@/test/brrbin"
import { server } from "@/test/msw/server"
import type { ProblemReportFacts, ProblemReportSender } from "@/types"

const canvas = vi.hoisted(() => ({ outputs: {} as Partial<Record<string, Blob>>, drawn: Promise.resolve() }))
vi.mock("@/components/problem-reports/canvas-image", () => ({
  drawOnCanvas: async () => {
    await canvas.drawn
    return async (type: ReportImageType) => canvas.outputs[type] ?? null
  },
  readAsDataURL: async () => "data:image/webp;base64,AA==",
}))

const facts: ProblemReportFacts = {
  brrbinUrl: BRRBIN_URL,
  qui: {
    version: "1.2.3",
    startedAt: "2026-11-19T08:00:00Z",
    os: "linux",
    arch: "amd64",
    appContainer: false,
    database: "sqlite",
    logLevel: "DEBUG",
    experimentalFeatures: ["problemReports"],
  },
  instances: [],
  notices: [],
  logs: { warnings: [], all: [] },
}

const octocat: ProblemReportSender = { anonymous: false, provider: "github", name: "octocat" }

function serve(sender: ProblemReportSender) {
  server.use(
    http.get("*/api/problem-reports/facts", () => HttpResponse.json(facts)),
    http.get("*/api/problem-reports/sender", () => HttpResponse.json(sender)),
    http.get("*/api/problem-reports", () => HttpResponse.json(sentReportList())),
    http.delete("*/api/problem-reports/sign-in", () => new HttpResponse(null, { status: 204 }))
  )
  return vi.spyOn(api, "sendProblemReport").mockResolvedValue({ id: "r1", submissionId: "s", title: "t", sentAt: "2026-11-19T09:00:00Z", status: "received", text: "x" })
}

async function openDialog(sender: string) {
  markClientSettingsUnavailable()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ProblemReportDialogRoot />
      </TooltipProvider>
    </QueryClientProvider>
  )
  openProblemReport()
  await screen.findByRole("button", { name: sender })
  await screen.findByRole("button", { name: "Details" })
  return screen.getByRole("textbox", { name: "What happened?" })
}

function image(size: number, type: string, name = "screen") {
  return new File([new Uint8Array(size)], name, { type })
}

beforeEach(() => {
  canvas.outputs = { "image/png": image(500, "image/png"), "image/webp": image(300, "image/webp") }
  canvas.drawn = Promise.resolve()
})

afterEach(() => {
  closeProblemReport()
  localStorage.clear()
  _resetClientSettingsForTests()
  _resetProblemReportDraftForTests()
})

describe("Report image", () => {
  it("shows no image field to an anonymous sender, and ignores a pasted image", async () => {
    serve({ anonymous: true })
    const textField = await openDialog("Anonymous")

    expect(screen.queryByRole("button", { name: "Pick an image" })).toBeNull()
    expect(screen.getByText("Sign in to attach an image")).not.toBeNull()
    expect(screen.queryByText(/not secrets in it/)).toBeNull()
    expect(fireEvent.paste(textField, { clipboardData: { files: [image(100, "image/png")] } })).toBe(true)
    expect(screen.queryByRole("img", { name: "The image to send" })).toBeNull()
  })

  it("takes a pasted image, shows its preview, says that secrets stay, and sends the encoded image", async () => {
    const sent = serve(octocat)
    const textField = await openDialog("octocat")
    expect(screen.getByText("qui removes the metadata of the image, but not secrets in it. Check the image before you send.")).not.toBeNull()

    const original = image(400, "image/png")
    expect(fireEvent.paste(textField, { clipboardData: { files: [original] } })).toBe(false)
    await screen.findByRole("img", { name: "The image to send" })
    fireEvent.change(textField, { target: { value: "The list is empty" } })
    fireEvent.click(screen.getByRole("button", { name: "Preview" }))
    expect(screen.getByRole("img", { name: "The image to send" })).not.toBeNull()
    expect(sent).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Back to report" }))
    expect(screen.getByDisplayValue("The list is empty")).not.toBeNull()
    expect(screen.getByRole("img", { name: "The image to send" })).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))

    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(sent.mock.calls[0][2]).toBe(canvas.outputs["image/webp"])
  })

  it("shows the percent of the image upload on Send, then the stage of qui", async () => {
    const sent = serve(octocat)
    let reportUpload: (fraction: number) => void = () => {}
    sent.mockImplementation((_report, _sender, _image, onUploadProgress) => {
      reportUpload = onUploadProgress ?? reportUpload
      return new Promise(() => {})
    })
    const textField = await openDialog("octocat")

    fireEvent.paste(textField, { clipboardData: { files: [image(400, "image/png")] } })
    await screen.findByRole("img", { name: "The image to send" })
    fireEvent.change(textField, { target: { value: "The list is empty" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))

    expect((await screen.findByRole("button", { name: "Sending image… 0%" })).hasAttribute("disabled")).toBe(true)
    act(() => reportUpload(0.426))
    expect(screen.getByRole("button", { name: "Sending image… 42%" })).not.toBeNull()
    act(() => reportUpload(1))
    expect(screen.getByRole("button", { name: "qui is forwarding the report…" })).not.toBeNull()
  })

  it("replaces the first image with a dropped one, and removes it", async () => {
    serve(octocat)
    const textField = await openDialog("octocat")

    fireEvent.paste(textField, { clipboardData: { files: [image(400, "image/png")] } })
    await screen.findByRole("img", { name: "The image to send" })
    canvas.outputs = { "image/jpeg": image(50, "image/jpeg") }
    fireEvent.drop(screen.getByRole("button", { name: "Replace" }), { dataTransfer: { files: [image(80, "image/jpeg")], types: ["Files"] } })
    await waitFor(() => expect(screen.getByRole("img", { name: "The image to send" })).not.toBeNull())

    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(screen.queryByRole("img", { name: "The image to send" })).toBeNull()
    expect(screen.getByRole("button", { name: "Pick an image" })).not.toBeNull()
  })

  it("says that an image larger than 10 MB after the encoding is too large, and sends none", async () => {
    const sent = serve(octocat)
    const textField = await openDialog("octocat")
    canvas.outputs = { "image/png": image((10 << 20) + 1, "image/png") }

    fireEvent.change(screen.getByLabelText("Pick an image", { selector: "input" }), { target: { files: [image(2000, "image/png")] } })
    expect((await screen.findByRole("alert")).textContent).toBe("The image is larger than 10 MB.")
    fireEvent.change(textField, { target: { value: "The list is empty" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(sent.mock.calls[0][2]).toBeUndefined()
  })

  it("refuses a GIF", async () => {
    serve(octocat)
    const textField = await openDialog("octocat")

    fireEvent.paste(textField, { clipboardData: { files: [image(100, "image/gif")] } })
    expect((await screen.findByRole("alert")).textContent).toBe("Pick a PNG, JPEG, or WebP image.")
    expect(screen.queryByRole("img", { name: "The image to send" })).toBeNull()
  })

  it("removes the image when the sender signs out, and sends none", async () => {
    const sent = serve(octocat)
    const textField = await openDialog("octocat")
    fireEvent.paste(textField, { clipboardData: { files: [image(400, "image/png")] } })
    await screen.findByRole("img", { name: "The image to send" })

    server.use(http.get("*/api/problem-reports/sender", () => HttpResponse.json({ anonymous: true })))
    fireEvent.keyDown(screen.getByRole("button", { name: "octocat" }), { key: "Enter" })
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }))

    await screen.findByRole("button", { name: "Anonymous" })
    expect(screen.queryByRole("img", { name: "The image to send" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Pick an image" })).toBeNull()
    fireEvent.change(textField, { target: { value: "The list is empty" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(sent.mock.calls[0][2]).toBeUndefined()
  })

  it("drops the image when the dialog closes", async () => {
    serve(octocat)
    const textField = await openDialog("octocat")
    fireEvent.paste(textField, { clipboardData: { files: [image(400, "image/png")] } })
    await screen.findByRole("img", { name: "The image to send" })

    closeProblemReport()
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "What happened?" })).toBeNull())
    openProblemReport()
    await screen.findByRole("button", { name: "Pick an image" })
    expect(screen.queryByRole("img", { name: "The image to send" })).toBeNull()
  })

  it("drops an image that was still being read when the sender signed out, also after a new sign-in", async () => {
    let draw = () => {}
    canvas.drawn = new Promise((resolve) => { draw = resolve })
    const { result, rerender } = renderHook(({ available }) => useReportImage(available, false), { initialProps: { available: true } })

    act(() => result.current.add(image(400, "image/png")))
    expect(result.current.state.phase).toBe("reading")
    rerender({ available: false })
    rerender({ available: true })
    await act(async () => draw())

    expect(result.current.state.phase).toBe("empty")
    expect(result.current.image).toBeUndefined()
  })

  it("sends a new submission id when the image changes after a failed Send, and keeps it for an unchanged retry", async () => {
    const sent = serve(octocat)
    sent.mockRejectedValueOnce(new APIError("unavailable", 503)).mockRejectedValueOnce(new APIError("unavailable", 503))
    const textField = await openDialog("octocat")
    fireEvent.change(textField, { target: { value: "The list is empty" } })
    const send = async (calls: number) => {
      await waitFor(() => expect((screen.getByRole("button", { name: /^Send/ }) as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
      await waitFor(() => expect(sent).toHaveBeenCalledTimes(calls))
    }

    await send(1)
    fireEvent.paste(textField, { clipboardData: { files: [image(400, "image/png")] } })
    await screen.findByRole("img", { name: "The image to send" })
    await send(2)
    await send(3)

    const ids = sent.mock.calls.map(([report]) => report.submissionId)
    expect(ids[1]).not.toBe(ids[0])
    expect(ids[2]).toBe(ids[1])
    expect(sent.mock.calls[2][2]).toBe(canvas.outputs["image/webp"])
  })
})
