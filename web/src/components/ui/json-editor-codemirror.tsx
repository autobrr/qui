/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { json, jsonParseLinter } from "@codemirror/lang-json"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { linter } from "@codemirror/lint"
import { tags } from "@lezer/highlight"
import CodeMirror, { EditorView } from "@uiw/react-codemirror"
import { useMemo } from "react"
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
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklch, var(--muted) 50%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "color-mix(in oklch, var(--primary) 25%, transparent)",
  },
  ".cm-matchingBracket": { backgroundColor: "color-mix(in oklch, var(--primary) 20%, transparent)" },
  ".cm-lintRange-error": { textDecoration: "underline wavy var(--destructive)", backgroundImage: "none" },
})

const quiHighlight = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--foreground)" },
  { tag: tags.string, color: "var(--chart-text-2, var(--chart-2))" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--chart-text-3, var(--chart-3))" },
])

const parseLinter = jsonParseLinter()
const jsonLint = linter((view) => parseLinter(view).map((d) => ({ ...d, to: view.state.doc.lineAt(d.from).to })))

const baseExtensions = [json(), jsonLint, quiTheme, syntaxHighlighting(quiHighlight), EditorView.lineWrapping]

const fillTheme = EditorView.theme({
  "&": { flex: "1 1 auto", minHeight: "min(200px, 30dvh)" },
  ".cm-scroller": { flex: "1 1 auto", minHeight: "0", overflow: "auto" },
  ".cm-content, .cm-gutter": { minHeight: "calc(min(200px, 30dvh) - 2px)" },
})

export default function JsonEditorCodeMirror({ value, onChange, placeholder, "aria-label": ariaLabel, fill = false }: JsonEditorProps) {
  const extensions = useMemo(
    () => [...baseExtensions, ...(fill ? [fillTheme] : []), EditorView.contentAttributes.of({ "aria-label": ariaLabel })],
    [ariaLabel, fill]
  )
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      theme="none"
      extensions={extensions}
      basicSetup={{ foldGutter: false, autocompletion: false }}
      className={fill ? "flex min-h-0 flex-auto flex-col" : undefined}
      minHeight={fill ? undefined : "200px"}
      maxHeight={fill ? undefined : "50dvh"}
    />
  )
}
