/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react"

import { drawOnCanvas, readAsDataURL } from "@/components/problem-reports/canvas-image"
import { encodeReportImage, type ReportImageRefusal } from "@/components/problem-reports/image"

type ReportImageState =
  | { phase: "empty" }
  | { phase: "reading" }
  | { phase: "ready"; image: Blob; preview: string }
  | { phase: "refused"; refusal: ReportImageRefusal }

export interface ReportImageControls {
  available: boolean
  disabled: boolean
  state: ReportImageState
  image: Blob | undefined
  add: (file: File) => void
  remove: () => void
  zone: {
    onPaste: (event: ClipboardEvent) => void
    onDragOver: (event: DragEvent) => void
    onDrop: (event: DragEvent) => void
  }
}

const EMPTY: ReportImageState = { phase: "empty" }

export function useReportImage(available: boolean, disabled: boolean): ReportImageControls {
  const [state, setState] = useState<ReportImageState>(EMPTY)
  const latest = useRef(0)
  if (!available && state !== EMPTY) setState(EMPTY)

  const take = (file: File) => {
    const id = ++latest.current
    setState({ phase: "reading" })
    void encodeReportImage(file, drawOnCanvas)
      .then(async (result) => result.ok
        ? { phase: "ready" as const, image: result.image, preview: await readAsDataURL(result.image) }
        : { phase: "refused" as const, refusal: result.refusal })
      .catch(() => ({ phase: "refused" as const, refusal: "unreadable" as const }))
      .then((next) => {
        if (id === latest.current) setState(next)
      })
  }
  const add = (file: File) => {
    if (available && !disabled) take(file)
  }
  const remove = () => {
    latest.current++
    setState(EMPTY)
  }

  return {
    available,
    disabled,
    state,
    image: state.phase === "ready" ? state.image : undefined,
    add,
    remove,
    zone: {
      onPaste: (event) => {
        const file = event.clipboardData.files[0]
        if (!available || !file) return
        event.preventDefault()
        add(file)
      },
      onDragOver: (event) => {
        if (!available || !event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        event.dataTransfer.dropEffect = disabled ? "none" : "copy"
      },
      onDrop: (event) => {
        const file = event.dataTransfer.files[0]
        if (!available || !file) return
        event.preventDefault()
        add(file)
      },
    },
  }
}
