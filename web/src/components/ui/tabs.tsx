/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import * as TabsPrimitive from "@radix-ui/react-tabs"
import * as React from "react"

import { cn } from "@/lib/utils"

function Tabs({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col", className)}
      {...props}
    />
  )
}

function TabsList({
  className,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  const listRef = React.useRef<HTMLDivElement>(null)
  const [indicator, setIndicator] = React.useState<{ x: number; width: number; animate: boolean } | null>(null)

  const updateIndicator = React.useCallback(() => {
    const list = listRef.current
    if (!list) return

    const activeTab = list.querySelector<HTMLElement>("[data-state=\"active\"]")
    if (!activeTab) return

    const x = activeTab.offsetLeft
    const width = activeTab.offsetWidth
    setIndicator(prev => {
      if (prev && prev.x === x && prev.width === width) return prev
      return { x, width, animate: prev !== null }
    })
  }, [])

  React.useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return

    const resizeObserver = new ResizeObserver(updateIndicator)
    const observeTabs = () => {
      resizeObserver.observe(list)
      list.querySelectorAll<HTMLElement>("[role=\"tab\"]").forEach(tab => resizeObserver.observe(tab))
    }

    const mutationObserver = new MutationObserver(() => {
      observeTabs()
      updateIndicator()
    })
    mutationObserver.observe(list, { attributes: true, attributeFilter: ["data-state"], childList: true, subtree: true })

    observeTabs()
    updateIndicator()

    return () => {
      mutationObserver.disconnect()
      resizeObserver.disconnect()
    }
  }, [updateIndicator])

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      className={cn(
        "bg-muted text-muted-foreground relative inline-flex h-9 w-fit items-center justify-center rounded-lg p-0.75 overflow-hidden",
        className
      )}
      {...props}
    >
      {indicator && (
        <div
          aria-hidden="true"
          className={cn(
            "bg-background dark:bg-input/30 border border-muted-foreground/30 absolute left-0 top-0.75 bottom-0.75 rounded-md shadow-sm will-change-transform",
            indicator.animate && "transition-[transform,width] duration-200 ease-out motion-reduce:transition-none"
          )}
          style={{ transform: `translateX(${indicator.x}px)`, width: indicator.width }}
        />
      )}
      {children}
    </TabsPrimitive.List>
  )
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "data-[state=active]:text-accent-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring text-muted-foreground hover:text-accent-foreground inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 relative z-1",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsContent, TabsList, TabsTrigger }
