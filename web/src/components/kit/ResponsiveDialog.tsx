/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentType, ReactNode } from "react"

import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { useIsPhone } from "@/hooks/useMediaQuery"
import { cn } from "@/lib/utils"

type PanelSlots = {
  title: ReactNode
  description?: ReactNode
  titleHidden?: boolean
  headerStart?: ReactNode
  headerAction?: ReactNode
  pinned?: ReactNode
  error?: ReactNode
  footer?: ReactNode
  children: ReactNode
}

type PanelBehavior = {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger?: ReactNode
  dismissible?: boolean
  closeButton?: boolean
  fullHeight?: boolean
  onOpenAutoFocus?: (event: Event) => void
  onCloseAutoFocus?: (event: Event) => void
}

export type BottomSheetProps = PanelSlots & PanelBehavior

export type ResponsiveDialogProps = BottomSheetProps & {
  size?: "default" | "wide"
}

type Frame = {
  gutter: string
  end: string
  header: string
  Title: ComponentType<{ className?: string; children: ReactNode }>
  Description: ComponentType<{ asChild?: boolean; className?: string; children: ReactNode }>
}

const PHONE_GUTTER = "pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
const PHONE_END = "pb-[max(1rem,env(safe-area-inset-bottom))]"

const DRAWER_FRAME: Frame = { gutter: PHONE_GUTTER, end: PHONE_END, header: "pt-4 pb-3", Title: DrawerTitle, Description: DrawerDescription }
const SHEET_FRAME: Frame = { gutter: PHONE_GUTTER, end: PHONE_END, header: "pt-4 pr-12 pb-3", Title: SheetTitle, Description: SheetDescription }
const DIALOG_FRAME: Frame = { gutter: "px-6", end: "pb-4", header: "pt-6 pr-12 pb-4", Title: DialogTitle, Description: DialogDescription }

function PanelLayout({ frame, slots }: { frame: Frame; slots: PanelSlots }) {
  const { title, description, titleHidden, headerStart, headerAction, pinned, error, footer, children } = slots
  const { Title, Description } = frame
  const titleNode = <Title className={cn("text-lg leading-tight font-semibold", titleHidden && "sr-only")}>{title}</Title>
  const descriptionNode = description && (
    <Description asChild>
      <div className={cn("text-sm text-muted-foreground", titleHidden && "sr-only")}>{description}</div>
    </Description>
  )
  const last = footer ? "footer" : error ? "error" : "body"

  return (
    <>
      {titleHidden ? <>{titleNode}{descriptionNode}</> : (
        <div className={cn("flex min-w-0 shrink-0 items-start gap-3 text-left", frame.gutter, frame.header)}>
          <div className="min-w-0 flex-1 space-y-1.5">
            {headerStart ? <div className="flex min-w-0 items-center gap-2">{headerStart}{titleNode}</div> : titleNode}
            {descriptionNode}
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}
      {pinned && <div className={cn("shrink-0 pb-2", frame.gutter)}>{pinned}</div>}
      <div className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain", frame.gutter, titleHidden && "pt-5", last === "body" ? frame.end : "pb-4")}>
        {children}
      </div>
      {error && (
        <p role="alert" className={cn("shrink-0 border-t border-destructive/30 bg-destructive/5 pt-2.5 text-sm text-destructive [overflow-wrap:anywhere]", frame.gutter, last === "error" ? frame.end : "pb-2.5")}>
          {error}
        </p>
      )}
      {footer && <div className={cn("shrink-0 border-t pt-3", frame.gutter, frame.end)}>{footer}</div>}
    </>
  )
}

function guardClose(dismissible: boolean, onOpenChange: (open: boolean) => void) {
  return (next: boolean) => {
    if (next || dismissible) onOpenChange(next)
  }
}

export function BottomSheet({ open, onOpenChange, trigger, dismissible = true, closeButton = false, fullHeight = false, onOpenAutoFocus, onCloseAutoFocus, ...slots }: BottomSheetProps) {
  const handleOpenChange = guardClose(dismissible, onOpenChange)
  const contentProps = {
    ...(slots.description ? {} : { "aria-describedby": undefined }),
    onOpenAutoFocus,
    onCloseAutoFocus,
  }

  if (closeButton) {
    return (
      <Sheet open={open} onOpenChange={handleOpenChange}>
        {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
        <SheetContent side="bottom" className={cn("max-h-[92dvh] gap-0 rounded-t-xl", fullHeight && "h-[92dvh]")} {...contentProps}>
          <PanelLayout frame={SHEET_FRAME} slots={slots} />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Drawer open={open} onOpenChange={handleOpenChange} dismissible={dismissible} repositionInputs={!slots.pinned}>
      {trigger && <DrawerTrigger asChild>{trigger}</DrawerTrigger>}
      <DrawerContent className={cn("max-h-[92dvh] outline-none", fullHeight && "h-[92dvh]")} {...contentProps}>
        <PanelLayout frame={DRAWER_FRAME} slots={slots} />
      </DrawerContent>
    </Drawer>
  )
}

export function ResponsiveDialog({ size = "default", closeButton, ...props }: ResponsiveDialogProps) {
  const phone = useIsPhone()
  if (phone) return <BottomSheet closeButton={closeButton} {...props} />

  const { open, onOpenChange, trigger, dismissible = true, fullHeight = false, onOpenAutoFocus, onCloseAutoFocus, ...slots } = props
  return (
    <Dialog open={open} onOpenChange={guardClose(dismissible, onOpenChange)}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className={cn("flex max-h-[85dvh] flex-col gap-0 p-0", fullHeight && "h-[85dvh]", size === "wide" ? "sm:max-w-3xl" : "sm:max-w-xl")}
        {...(slots.description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <PanelLayout frame={DIALOG_FRAME} slots={slots} />
      </DialogContent>
    </Dialog>
  )
}
