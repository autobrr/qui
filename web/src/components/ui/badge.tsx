/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-md border px-2 py-0.5 font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 supports-[text-box:trim-both]:[&>:is([data-slot=badge-label],[data-slot=truncated-text])]:[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both]:[&>:is([data-slot=badge-label],[data-slot=truncated-text])]:py-[calc((1lh-1cap)/2)] gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-white [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        success: "border-success/20 bg-success/10 text-success",
        warning: "border-warning/20 bg-warning/10 text-warning",
        info: "border-info/20 bg-info/10 text-info",
      },
      size: {
        default: "text-xs",
        sm: "text-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function labelText(children: React.ReactNode): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  let text = ""
  const flush = () => {
    if (text.trim() !== "") {
      nodes.push(<span data-slot="badge-label">{text}</span>)
    }
    text = ""
  }
  const walk = (node: React.ReactNode) => {
    React.Children.forEach(node, (child) => {
      if (typeof child === "string" || typeof child === "number") {
        text += child
      } else if (React.isValidElement<{ children?: React.ReactNode }>(child) && child.type === React.Fragment) {
        walk(child.props.children)
      } else if (child !== null && child !== undefined && typeof child !== "boolean") {
        flush()
        nodes.push(child)
      }
    })
  }
  walk(children)
  flush()
  return nodes
}

function Badge({
  className,
  variant,
  size,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const badgeProps = { "data-slot": "badge", className: cn(badgeVariants({ variant, size }), className), ...props }

  if (asChild && React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return React.createElement(Slot, badgeProps, React.cloneElement(children, undefined, ...labelText(children.props.children)))
  }

  return React.createElement("span", badgeProps, ...labelText(children))
}

export { Badge, badgeVariants }
