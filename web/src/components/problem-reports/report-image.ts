/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState, type ClipboardEvent, type DragEvent } from "react"

import { drawOnCanvas, readAsDataURL } from "@/components/problem-reports/canvas-image"
import { newSubmissionId } from "@/components/problem-reports/draft"
import { encodeReportImage, type ReportImageRefusal } from "@/components/problem-reports/image"

type ReportImageState =
  | { phase: "empty" }
  | { phase: "reading" }
  | { phase: "ready"; image: Blob; preview: string; key: string }
  | { phase: "refused"; refusal: ReportImageRefusal }

export interface ReportImageControls {
  available: boolean
  disabled: boolean
  state: ReportImageState
  image: Blob | undefined
  key: string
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
  if (!available && state !== EMPTY) setState(EMPTY)

  const take = (file: File) => {
    const reading: ReportImageState = { phase: "reading" }
    setState(reading)
    void encodeReportImage(file, drawOnCanvas)
      .then(async (result): Promise<ReportImageState> => result.ok
        ? { phase: "ready", image: result.image, preview: await readAsDataURL(result.image), key: newSubmissionId() }
        : { phase: "refused", refusal: result.refusal })
      .catch((): ReportImageState => ({ phase: "refused", refusal: "unreadable" }))
      .then((next) => setState((current) => current === reading ? next : current))
  }
  const add = (file: File) => {
    if (available && !disabled) take(file)
  }
  const remove = () => setState(EMPTY)

  return {
    available,
    disabled,
    state,
    image: state.phase === "ready" ? state.image : undefined,
    key: state.phase === "ready" ? state.key : "",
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
