/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const sidebarRowClassName = "relative flex items-center gap-3 rounded-md px-3 py-1.5 text-sm font-medium short:py-1 short:text-13/5"
export const sidebarIconOnlyRowClassName = "overflow-hidden whitespace-nowrap"
export const sidebarRowStateClassName = (isActive: boolean) => isActive ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:transition-colors hover:duration-200 hover:ease-out"

export const phoneTabClassName = "flex flex-col items-center justify-center gap-1 px-0.5 py-2 text-xs font-medium transition-colors min-w-0 flex-1"
export const phoneTabStateClassName = (active: boolean) => active ? "text-primary" : "text-muted-foreground hover:text-foreground"
