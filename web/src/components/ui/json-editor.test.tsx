/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { diagnosticCount, forceLinting } from "@codemirror/lint"
import { cleanup, render } from "@testing-library/react"
import { EditorView } from "@uiw/react-codemirror"
import { afterEach, describe, expect, it } from "vitest"
import { JsonEditor, preloadJsonEditor } from "./json-editor"

afterEach(cleanup)

async function lintMarks(value: string) {
  await preloadJsonEditor()
  const { container } = render(<JsonEditor value={value} onChange={() => {}} aria-label="json" />)
  const editor = container.querySelector<HTMLElement>(".cm-editor")
  const view = editor ? EditorView.findFromDOM(editor) : null
  if (!view) throw new Error("no CodeMirror view")
  forceLinting(view)
  await new Promise(resolve => setTimeout(resolve, 0))
  return diagnosticCount(view.state)
}

describe("JsonEditor", () => {
  it("renders CodeMirror on the first render once preloaded", async () => {
    await preloadJsonEditor()
    const { container } = render(<JsonEditor value="{}" onChange={() => {}} aria-label="json" />)

    expect(container.querySelector(".cm-editor")).not.toBeNull()
    expect(container.querySelector("textarea")).toBeNull()
  })

  it.each(["", "  \n "])("marks no error in a blank box (%j)", async value => {
    expect(await lintMarks(value)).toBe(0)
  })

  it("marks an error in JSON that does not parse", async () => {
    expect(await lintMarks("{")).toBe(1)
  })
})
