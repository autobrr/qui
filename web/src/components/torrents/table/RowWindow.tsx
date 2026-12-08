/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ReactNode } from "react"

const ROW_LAYER_FILL = "color-mix(in srgb, var(--background) 1%, transparent)"

interface RowWindowProps {
  top: number
  bottom: number
  listTop: number
  listHeight: number
  scrollPaddingBottom?: string
  children: ReactNode
}

export function RowWindow({ top, bottom, listTop, listHeight, scrollPaddingBottom = "0px", children }: RowWindowProps) {
  const boxTop = Math.max(0, top - listTop)
  const height = bottom - boxTop
  return (
    <>
      <div style={{ height: `${boxTop}px` }} />
      <div
        style={{
          position: "sticky",
          height: `${height}px`,
          insetBlockStart: `min(0px, calc(100% + ${scrollPaddingBottom} - ${height}px))`,
          insetBlockEnd: `min(0px, calc(100% - ${height}px))`,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: `${listHeight}px`,
            transform: `translateY(${-boxTop}px)`,
            willChange: "transform",
            backgroundColor: ROW_LAYER_FILL,
          }}
        >
          {children}
        </div>
      </div>
    </>
  )
}
