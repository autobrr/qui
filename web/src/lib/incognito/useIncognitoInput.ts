/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"
import type { IncognitoView } from "."

export function useIncognitoInput(view: IncognitoView, kind: "savePath" | "filePath" | "comment" | "tags" | "category" | "tag" | "tracker", value: string, draft: boolean, onChange: (value: string) => void) {
  const [typed, setTyped] = useState<string | null>(null)
  if (typed !== null && (!view.on || !draft || typed !== value)) setTyped(null)
  const hidden = view.on && typed === null && value !== ""

  return {
    hidden,
    value: hidden ? "" : value,
    placeholder: hidden ? view[kind](value) : undefined,
    clearOnDelete(input: HTMLInputElement | null, change = onChange) {
      if (!input) return
      input.onbeforeinput = hidden ? event => {
        if (event.isComposing || input.disabled || input.readOnly) return
        if (event.inputType.startsWith("delete")) {
          event.preventDefault()
          change("")
        }
      } : null
    },
    edit(next: string, change = onChange) {
      if (view.on) setTyped(next)
      change(next)
    },
    pick(next: string) {
      setTyped(null)
      onChange(next)
    },
  }
}
