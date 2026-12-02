/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { jsonLanguage } from "@codemirror/lang-json"
import { StreamLanguage, type StringStream } from "@codemirror/language"
import { highlightCode, tagHighlighter } from "@lezer/highlight"
import type { ReactNode } from "react"

import { type CodeLanguage, CodeLines } from "./code-block"
import { codeHighlightClasses } from "./code-highlight"

function quoted(stream: StringStream): boolean {
  const quote = stream.match(/^["']/)
  if (!quote || quote === true) return false
  while (!stream.eol()) {
    const next = stream.next()
    if (next === "\\" && quote[0] === "\"") stream.next()
    else if (next === quote[0]) break
  }
  return true
}

const shellLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.match(/^\\./)) return null
    if (quoted(stream)) return "string"
    if (!stream.match(/^[^\s"'\\]+/)) stream.next()
    return null
  },
})

const tomlLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.sol() && stream.match(/^\[[^\]]*\]/)) return "heading"
    if (quoted(stream)) return stream.match(/^\s*=/, false) ? "propertyName" : "string"
    if (stream.match(/^[\w-]+(?=\s*=)/)) return "propertyName"
    if (stream.match(/^(true|false)\b/)) return "bool"
    if (stream.match(/^-?\d[\d._]*/)) return "number"
    stream.next()
    return null
  },
})

const parsers = { json: jsonLanguage.parser, shell: shellLanguage.parser, toml: tomlLanguage.parser }

const highlighter = tagHighlighter(codeHighlightClasses)

export default function HighlightedCode({ code, language }: { code: string; language: CodeLanguage }) {
  const lines: ReactNode[][] = [[]]
  highlightCode(
    code,
    parsers[language].parse(code),
    highlighter,
    (text, classes) => {
      const line = lines[lines.length - 1]
      line.push(classes ? <span key={line.length} className={classes}>{text}</span> : text)
    },
    () => lines.push([])
  )
  return <CodeLines code={code} line={(_, index) => lines[index]} />
}
