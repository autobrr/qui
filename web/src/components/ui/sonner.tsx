/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Toaster as Sonner } from "sonner"

import { useTheme } from "@/hooks/useTheme"

export const aboveBottomBar = "above-bottom-bar"

const bottomBarGap = "calc(env(safe-area-inset-bottom) + var(--bottom-bars, 4rem) + 1rem)"

const Toaster = ({ id }: { id?: typeof aboveBottomBar }) => {
  const { showsDark } = useTheme()
  return (
    <Sonner
      id={id}
      theme={showsDark ? "dark" : "light"}
      className="toaster group"
      offset={id ? { bottom: bottomBarGap } : undefined}
      mobileOffset={{ top: "calc(env(safe-area-inset-top) + 16px)", ...(id && { bottom: bottomBarGap }) }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
    />
  )
}

export { Toaster }
