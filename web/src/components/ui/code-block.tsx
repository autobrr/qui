/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { lazy, Suspense } from "react"

import { CopyButton } from "./copy-button"

export type CodeLanguage = "json" | "shell" | "toml"

interface CodeBlockProps {
  code: string
  language: CodeLanguage
  label: string
}

const HighlightedCode = lazy(() => import("./code-block-highlight"))

export function CodeBlock({ code, language, label }: CodeBlockProps) {
  return (
    <div className="flex items-start gap-1 rounded-md border bg-muted/30 py-1 pr-1 pl-3">
      <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-13 max-sm:text-xs">
        <Suspense fallback={code}>
          <HighlightedCode code={code} language={language} />
        </Suspense>
      </pre>
      <CopyButton value={code} label={label} className="size-8 shrink-0 max-sm:size-10" iconClassName="size-4" />
    </div>
  )
}
