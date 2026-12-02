/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { lazy, type ReactNode, Suspense } from "react"
import { useTranslation } from "react-i18next"

import { CopyButton } from "./copy-button"

export type CodeLanguage = "json" | "shell" | "toml"

interface CodeBlockProps {
  code: string
  language: CodeLanguage
  label: string
}

const HighlightedCode = lazy(() => import("./code-block-highlight"))

export function CodeLines({ code, line }: { code: string; line: (text: string, index: number) => ReactNode }) {
  return code.split("\n").map((text, index, lines) => {
    const indent = text.search(/\S|$/) + 2
    return (
      <span key={index} className="block" style={{ paddingLeft: `${indent}ch`, textIndent: `-${indent}ch` }}>
        {line(text, index)}
        {index < lines.length - 1 && "\n"}
      </span>
    )
  })
}

const LANGUAGE_KEYS = { json: "codeBlock.json", shell: "codeBlock.shell", toml: "codeBlock.toml" } as const

export function CodeBlock({ code, language, label }: CodeBlockProps) {
  const { t } = useTranslation("common")
  return (
    <div className="overflow-hidden rounded-md border bg-muted/30">
      <div className="flex items-center justify-between gap-2 border-b py-1 pr-1.5 pl-3">
        <span className="text-xs text-muted-foreground">{t(LANGUAGE_KEYS[language])}</span>
        <CopyButton value={code} label={label} className="relative size-7 shrink-0 pointer-coarse:after:absolute pointer-coarse:after:-inset-2" />
      </div>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-13 max-sm:text-xs max-sm:whitespace-pre-wrap max-sm:[overflow-wrap:anywhere]">
        <Suspense fallback={<CodeLines code={code} line={(text) => text} />}>
          <HighlightedCode code={code} language={language} />
        </Suspense>
      </pre>
    </div>
  )
}
