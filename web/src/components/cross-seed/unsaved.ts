/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useImperativeHandle, type Ref } from "react"

export interface UnsavedHandle {
  dirty: () => boolean
}

export type UnsavedRef = Ref<UnsavedHandle> | undefined

export function useUnsavedMark(ref: UnsavedRef, dirty: boolean) {
  useImperativeHandle(ref, () => ({ dirty: () => dirty }), [dirty])
}

export function sameForm<T>(form: T, saved: T): boolean {
  return JSON.stringify(form) === JSON.stringify(saved)
}
