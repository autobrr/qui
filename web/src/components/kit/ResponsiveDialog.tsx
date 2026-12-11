/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { XIcon } from "lucide-react"
import type { ComponentType, CSSProperties, ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { COARSE_POINTER_QUERY, useIsPhone, useMediaQuery } from "@/hooks/useMediaQuery"
import {
  compactViewport,
  drawerAboveKeyboard,
  isTextControl,
  keyboardOpen,
  PANEL_TOP_CLEAR,
  useVisualViewport,
  VIEWPORT_GLIDE,
  type VisualViewportState
} from "@/hooks/useVisualViewport"
import { cn } from "@/lib/utils"

export type PanelKind = "quick" | "form"
export type DesktopDialogSize = "sm" | "default" | "wide" | "xl"
type BodyScroll = "auto" | "none"

type PanelSlots = {
  title: ReactNode
  description?: ReactNode
  titleHidden?: boolean
  headerStart?: ReactNode
  headerAction?: ReactNode
  pinned?: ReactNode
  error?: ReactNode
  footer?: ReactNode
  children?: ReactNode
}

type PanelBehavior = {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger?: ReactNode
  dismissible?: boolean
  onOpenAutoFocus?: (event: Event) => void
  onCloseAutoFocus?: (event: Event) => void
}

type PanelShape =
  | { kind: "quick"; closeButton?: boolean; blockBack?: never }
  | { kind: "form"; closeButton?: never; blockBack?: boolean }

export type BottomSheetProps = PanelSlots & PanelBehavior & ({ kind?: "quick"; closeButton?: boolean } | { kind: "form"; closeButton?: never })

export type ResponsiveDialogProps = PanelSlots & PanelBehavior & PanelShape & {
  size?: DesktopDialogSize
  role?: "dialog" | "alertdialog"
  bodyScroll?: BodyScroll
}

type Frame = {
  gutter: string
  end: string
  header: string
  close: string
  Title: ComponentType<{ className?: string; children: ReactNode }>
  Description: ComponentType<{ asChild?: boolean; className?: string; children: ReactNode }>
}

type Scroll = BodyScroll | "panel"

const DIALOG_WIDTH: Record<DesktopDialogSize, string> = {
  sm: "sm:max-w-md",
  default: "sm:max-w-xl",
  wide: "sm:max-w-3xl",
  xl: "sm:max-w-5xl",
}

const PHONE_GUTTER = "pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
const PHONE_END = "pb-[max(1rem,env(safe-area-inset-bottom))]"
const PHONE_END_ABOVE_KEYBOARD = "pb-3"
const PHONE_CLOSE = "right-[max(0.5rem,env(safe-area-inset-right))] size-11"

const DRAWER_FRAME: Frame = { gutter: PHONE_GUTTER, end: PHONE_END, header: "pt-4 pb-3", close: cn(PHONE_CLOSE, "top-8"), Title: DrawerTitle, Description: DrawerDescription }
const SHEET_LAYOUT = { gutter: PHONE_GUTTER, end: PHONE_END, header: "pt-4 pb-3", close: cn(PHONE_CLOSE, "top-2") }
const SHEET_FRAME: Frame = { ...SHEET_LAYOUT, Title: SheetTitle, Description: SheetDescription }
const DIALOG_SHEET_FRAME: Frame = { ...SHEET_LAYOUT, Title: DialogTitle, Description: DialogDescription }
const ALERT_SHEET_FRAME: Frame = { ...SHEET_LAYOUT, Title: AlertDialogTitle, Description: AlertDialogDescription }
const DIALOG_FRAME: Frame = { gutter: "px-6", end: "pb-4", header: "pt-6 pb-4", close: "top-4 right-4", Title: DialogTitle, Description: DialogDescription }
const ALERT_FRAME: Frame = { ...DIALOG_FRAME, Title: AlertDialogTitle, Description: AlertDialogDescription }
const SHEET_SURFACE = "inset-x-0 top-auto bottom-0 h-auto max-h-none w-full max-w-none translate-x-0 translate-y-0 rounded-none rounded-t-xl border-0 border-t sm:max-w-none data-[state=closed]:fade-out-100! data-[state=open]:fade-in-100! data-[state=closed]:zoom-out-100! data-[state=open]:zoom-in-100! data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=open]:duration-300 data-[state=closed]:duration-200"

type LayoutProps = {
  frame: Frame
  slots: PanelSlots
  scroll: Scroll
  aboveKeyboard?: boolean
  close?: { disabled: boolean; onClose: () => void }
}

function PanelLayout({ frame, slots, scroll, aboveKeyboard = false, close }: LayoutProps) {
  const { t } = useTranslation("common")
  const { title, description, titleHidden, headerStart, headerAction, pinned, error, footer, children } = slots
  const { Title, Description } = frame
  const end = aboveKeyboard ? PHONE_END_ABOVE_KEYBOARD : frame.end
  const hasBody = children !== undefined && children !== null && children !== false
  const last = footer ? "footer" : error ? "error" : "body"
  const titleNode = <Title className={cn("text-lg leading-tight font-semibold [overflow-wrap:anywhere]", titleHidden && "sr-only")}>{title}</Title>
  const descriptionNode = description && (
    <Description asChild>
      <div className={cn("text-sm text-muted-foreground [overflow-wrap:anywhere]", titleHidden && "sr-only")}>{description}</div>
    </Description>
  )

  return (
    <>
      {titleHidden ? <>{titleNode}{descriptionNode}</> : (
        <div className={cn("flex min-w-0 shrink-0 items-start gap-3 text-left", frame.gutter, frame.header, close && "pr-12")}>
          <div className="min-w-0 flex-1 space-y-1.5">
            {headerStart ? <div className="flex min-w-0 items-center gap-2">{headerStart}{titleNode}</div> : titleNode}
            {descriptionNode}
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}
      {pinned && <div className={cn("shrink-0 pb-2", frame.gutter)}>{pinned}</div>}
      {hasBody && (
        <div
          className={cn(
            "min-w-0",
            scroll === "auto" && "min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain",
            scroll === "none" && "flex min-h-0 flex-1 flex-col",
            scroll === "panel" && "shrink-0",
            frame.gutter,
            titleHidden && "pt-5",
            last === "body" ? end : "pb-4"
          )}
        >
          {children}
        </div>
      )}
      {error && (
        <p role="alert" className={cn("shrink-0 border-t border-destructive/30 bg-destructive/5 pt-2.5 text-sm text-destructive [overflow-wrap:anywhere]", frame.gutter, last === "error" ? end : "pb-2.5")}>
          {error}
        </p>
      )}
      {footer && <div className={cn("shrink-0 pt-3", (hasBody || error) && "border-t", frame.gutter, end)}>{footer}</div>}
      {close && (
        <Button type="button" variant="ghost" size="icon" className={cn("absolute text-muted-foreground", frame.close)} disabled={close.disabled} onClick={close.onClose} aria-label={t("actions.close")}>
          <XIcon />
        </Button>
      )}
    </>
  )
}

function guardClose(dismissible: boolean, onOpenChange: (open: boolean) => void) {
  return (next: boolean) => {
    if (next || dismissible) onOpenChange(next)
  }
}

function focusContent(event: Event) {
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
}

function keyboardStaysDown(onOpenAutoFocus?: (event: Event) => void) {
  return (event: Event) => {
    onOpenAutoFocus?.(event)
    if (event.defaultPrevented && !isTextControl(document.activeElement)) return
    focusContent(event)
  }
}

function dropAutoFocus(content: HTMLElement | null) {
  if (content && isTextControl(document.activeElement) && content.contains(document.activeElement)) content.focus()
}

function dropTouchAutoFocus(content: HTMLElement | null) {
  if (window.matchMedia?.(COARSE_POINTER_QUERY).matches) dropAutoFocus(content)
}

function closeOf(kind: PanelKind, closeButton: boolean | undefined, footer: ReactNode, dismissible: boolean, close: () => void) {
  const shown = kind === "form" || (closeButton ?? !footer)
  return shown ? { disabled: !dismissible, onClose: close } : undefined
}

function describedBy(description: ReactNode) {
  return description ? {} : { "aria-describedby": undefined }
}

type PhonePanelProps = PanelSlots & PanelBehavior & {
  kind: PanelKind
  closeButton?: boolean
  role: "dialog" | "alertdialog"
  bodyScroll: BodyScroll
}

function PhonePanel({ kind, closeButton, role, bodyScroll, open, onOpenChange, trigger, dismissible = true, onOpenAutoFocus, onCloseAutoFocus, ...slots }: PhonePanelProps) {
  const viewport = useVisualViewport(open)
  const handleOpenChange = guardClose(dismissible, onOpenChange)
  const aboveKeyboard = keyboardOpen(viewport)
  const close = closeOf(kind, closeButton, slots.footer, dismissible, () => handleOpenChange(false))
  const glide = viewport.animateResize && VIEWPORT_GLIDE

  if (kind === "form") {
    const compact = compactViewport(viewport)
    return (
      <Sheet open={open} onOpenChange={handleOpenChange}>
        {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
        <SheetContent
          side="bottom"
          hideClose
          role={role}
          data-viewport-reveal=""
          className={cn("gap-0 rounded-t-xl outline-none", compact && "overflow-y-auto overscroll-contain", glide)}
          style={formSheetFrame(viewport)}
          {...describedBy(slots.description)}
          ref={dropAutoFocus}
          onOpenAutoFocus={keyboardStaysDown(onOpenAutoFocus)}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <PanelLayout frame={SHEET_FRAME} slots={slots} scroll={compact ? "panel" : bodyScroll} aboveKeyboard={aboveKeyboard} close={close} />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Drawer open={open} onOpenChange={handleOpenChange} dismissible={dismissible} repositionInputs={false}>
      {trigger && <DrawerTrigger asChild>{trigger}</DrawerTrigger>}
      <DrawerContent
        role={role}
        data-viewport-reveal=""
        className={cn("mt-0 min-h-0 outline-none", glide)}
        style={drawerAboveKeyboard(viewport, 0.92)}
        {...describedBy(slots.description)}
        ref={dropAutoFocus}
        onOpenAutoFocus={keyboardStaysDown(onOpenAutoFocus)}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <PanelLayout frame={DRAWER_FRAME} slots={slots} scroll={bodyScroll} aboveKeyboard={aboveKeyboard} close={close} />
      </DrawerContent>
    </Drawer>
  )
}

function formSheetFrame(viewport: VisualViewportState): CSSProperties | undefined {
  if (viewport.height <= 0) return undefined
  return {
    top: `calc(${viewport.top}px + ${PANEL_TOP_CLEAR})`,
    bottom: "auto",
    height: `calc(${viewport.height}px - ${PANEL_TOP_CLEAR})`,
  }
}

function dialogFrame(kind: PanelKind, viewport: VisualViewportState): CSSProperties {
  const maxHeight = `${Math.max(0, viewport.height - 24)}px`
  if (kind === "form") return { top: `${viewport.top + 12}px`, maxHeight }
  return { top: `${viewport.top + viewport.height / 2}px`, maxHeight }
}

export function BottomSheet({ kind = "quick", ...props }: BottomSheetProps) {
  return <PhonePanel kind={kind} role="dialog" bodyScroll="auto" {...props} />
}

export function ResponsiveDialog({ kind, size = "default", role = "dialog", closeButton, blockBack, bodyScroll = "auto", ...props }: ResponsiveDialogProps) {
  const phone = useIsPhone()
  const coarse = useMediaQuery(COARSE_POINTER_QUERY)
  const asSheet = phone && kind === "form"
  const viewport = useVisualViewport(props.open && (asSheet || (coarse && !phone)))

  if (phone && kind === "quick") return <PhonePanel kind={kind} closeButton={closeButton} role={role} bodyScroll={bodyScroll} {...props} />

  const { open, onOpenChange, trigger, dismissible = true, onOpenAutoFocus, onCloseAutoFocus, ...slots } = props
  const handleOpenChange = guardClose(dismissible, onOpenChange)
  const close = closeOf(kind, closeButton, slots.footer, dismissible, () => handleOpenChange(false))
  const compact = asSheet && compactViewport(viewport)
  const aboveKeyboard = asSheet && keyboardOpen(viewport)
  const capped = !asSheet && coarse && keyboardOpen(viewport)
  const contentProps = {
    "data-slot": asSheet ? "sheet-content" : role === "alertdialog" ? "alert-dialog-content" : "dialog-content",
    "data-viewport-reveal": "",
    className: cn(
      "flex flex-col gap-0 p-0 outline-none",
      asSheet ? cn(SHEET_SURFACE, compact && "overflow-y-auto overscroll-contain", viewport.animateResize && VIEWPORT_GLIDE) : cn(
        "max-h-[85dvh]",
        DIALOG_WIDTH[size],
        kind === "form" && "top-[7.5dvh] translate-y-0",
        capped && viewport.animateResize && VIEWPORT_GLIDE
      )
    ),
    style: asSheet ? formSheetFrame(viewport) : capped ? dialogFrame(kind, viewport) : undefined,
    ...describedBy(slots.description),
    ref: dropTouchAutoFocus,
    onOpenAutoFocus: coarse ? keyboardStaysDown(onOpenAutoFocus) : onOpenAutoFocus,
    onCloseAutoFocus,
  }

  if (role === "alertdialog") {
    return (
      <AlertDialog open={open} onOpenChange={handleOpenChange} blockBack={blockBack}>
        {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
        <AlertDialogContent {...contentProps}>
          <PanelLayout frame={asSheet ? ALERT_SHEET_FRAME : ALERT_FRAME} slots={slots} scroll={compact ? "panel" : bodyScroll} aboveKeyboard={aboveKeyboard} close={close} />
        </AlertDialogContent>
      </AlertDialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} blockBack={blockBack}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent showCloseButton={false} {...contentProps}>
        <PanelLayout frame={asSheet ? DIALOG_SHEET_FRAME : DIALOG_FRAME} slots={slots} scroll={compact ? "panel" : bodyScroll} aboveKeyboard={aboveKeyboard} close={close} />
      </DialogContent>
    </Dialog>
  )
}
