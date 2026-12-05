/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { json, jsonParseLinter } from "@codemirror/lang-json"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { linter } from "@codemirror/lint"
import CodeMirror, { EditorView } from "@uiw/react-codemirror"
import { useMemo } from "react"
import { codeHighlightClasses } from "./code-highlight"
import type { JsonEditorProps } from "./json-editor"

const quiTheme = EditorView.theme({
  "&": {
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    fontSize: "0.875rem",
    border: "1px solid var(--input)",
    borderRadius: "var(--radius)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)" },
  ".cm-content": { caretColor: "var(--foreground)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
    borderTopLeftRadius: "calc(var(--radius) - 1px)",
    borderBottomLeftRadius: "calc(var(--radius) - 1px)",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklch, var(--muted) 50%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "color-mix(in oklch, var(--primary) 25%, transparent)",
  },
  ".cm-matchingBracket": { backgroundColor: "color-mix(in oklch, var(--primary) 20%, transparent)" },
  ".cm-lintRange-error": { textDecoration: "underline wavy var(--destructive)", backgroundImage: "none" },
})

const quiHighlight = HighlightStyle.define(codeHighlightClasses)

const parseLinter = jsonParseLinter()

function isBlank(view: EditorView) {
  for (const chunk of view.state.doc.iter()) if (chunk.trim() !== "") return false
  return true
}

const jsonLint = linter((view) => isBlank(view) ? [] : parseLinter(view).map((d) => ({ ...d, to: view.state.doc.lineAt(d.from).to })))

const baseExtensions = [json(), jsonLint, quiTheme, syntaxHighlighting(quiHighlight), EditorView.lineWrapping]

const fillTheme = EditorView.theme({
  "&": { flex: "1 1 auto", minHeight: "min(200px, 30dvh)" },
  ".cm-scroller": { flex: "1 1 auto", minHeight: "0", overflow: "auto" },
  ".cm-content, .cm-gutter": { minHeight: "calc(min(200px, 30dvh) - 2px)" },
})

const shortTheme = EditorView.theme({
  ".cm-content, .cm-gutter": { minHeight: "calc(5rem - 2px)" },
})

const sizes = {
  default: { theme: [], heights: { minHeight: "200px", maxHeight: "50dvh" } },
  fill: { theme: [fillTheme], heights: { minHeight: undefined, maxHeight: undefined } },
  short: { theme: [shortTheme], heights: { minHeight: "5rem", maxHeight: "min(200px, 30dvh)" } },
}

export default function JsonEditorCodeMirror({ value, onChange, placeholder, "aria-label": ariaLabel, size }: JsonEditorProps) {
  const { theme, heights } = sizes[size ?? "default"]
  const extensions = useMemo(
    () => [...baseExtensions, ...theme, EditorView.contentAttributes.of({ "aria-label": ariaLabel })],
    [ariaLabel, theme]
  )
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      theme="none"
      extensions={extensions}
      basicSetup={{ foldGutter: false, autocompletion: false }}
      className={size === "fill" ? "flex min-h-0 flex-auto flex-col" : undefined}
      {...heights}
    />
  )
}
