/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Toaster as Sonner } from "sonner"

import { useTheme } from "@/hooks/useTheme"

const Toaster = () => {
  const { dark, currentTheme } = useTheme()
  return (
    <Sonner
      theme={dark && !currentTheme.lightOnly ? "dark" : "light"}
      className="toaster group"
      mobileOffset={{ top: "calc(env(safe-area-inset-top) + 16px)" }}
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
