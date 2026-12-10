/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readClientSetting, subscribeClientSettingsPrefix } from "@/lib/client-settings"
import { isMac } from "@/lib/keyboard"
import { COMMANDS, type CommandId, type CommandOwner, type OwnerCommandId } from "./commands"
import {
  buildEffectiveShortcuts,
  SHORTCUT_SETTING_PREFIX,
  shortcutSettingKey,
  type EffectiveShortcuts
} from "./effective-set"
import type { Platform } from "./press"
import {
  resolveShortcutAction,
  type ControlFocusKind,
  type FocusContext
} from "./resolver"

export interface CommandHandler {
  readonly canRun: () => boolean
  readonly run: () => void
}

export type OwnerHandlers<O extends CommandOwner> = Readonly<
  Record<OwnerCommandId<O>, CommandHandler>
>

const RAW_SETTING_OPTIONS = { defaultValue: "", parse: (raw: string) => raw }

const NON_TEXT_INPUT_TYPES = new Set([
  "button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit",
])

const FIELD_ROLES = new Set(["textbox", "searchbox", "spinbutton"])

const ROLE_TO_CONTROL = new Map<string, ControlFocusKind>([
  ["button", "button"],
  ["link", "link"],
  ["checkbox", "checkbox"],
  ["radio", "radio"],
  ["switch", "switch"],
  ["tab", "tab"],
  ["menuitem", "menuitem"],
  ["menuitemcheckbox", "menuitem"],
  ["menuitemradio", "menuitem"],
  ["option", "option"],
  ["slider", "slider"],
  ["combobox", "combobox"],
  ["listbox", "listbox"],
  ["treeitem", "treeitem"],
])

const OVERLAY_SELECTOR = [
  "[role=\"dialog\"]",
  "[role=\"alertdialog\"]",
  "[role=\"menu\"]",
  "[role=\"listbox\"]",
  "dialog[open]",
  "[data-slot=\"dialog-content\"]",
  "[data-slot=\"alert-dialog-content\"]",
  "[data-slot=\"sheet-content\"]",
  "[data-slot=\"popover-content\"]",
  "[data-slot=\"dropdown-menu-content\"]",
  "[data-slot=\"dropdown-menu-sub-content\"]",
  "[data-slot=\"context-menu-content\"]",
  "[data-slot=\"context-menu-sub-content\"]",
  "[data-slot=\"select-content\"]",
  "[data-vaul-drawer]",
  "[data-command-palette]",
].map((selector) => `${selector}:not([data-state="closed"]):not([hidden])`).join(", ")

type HandlerGetter = () => CommandHandler | undefined

const registeredOwners = new Map<CommandOwner, () => Readonly<Record<string, CommandHandler>>>()
const commandHandlers = new Map<string, HandlerGetter>()

let recording = false
let cachedEffectiveSet: EffectiveShortcuts<CommandId, CommandOwner> | null = null
let subscribed = false

function getEffectiveShortcuts(): EffectiveShortcuts<CommandId, CommandOwner> {
  if (!subscribed && typeof window !== "undefined") {
    subscribed = true
    subscribeClientSettingsPrefix(SHORTCUT_SETTING_PREFIX, () => {
      cachedEffectiveSet = null
    })
  }
  if (cachedEffectiveSet === null) {
    const values: Record<string, string> = {}
    for (const command of COMMANDS) {
      const raw = readClientSetting(shortcutSettingKey(command.id), RAW_SETTING_OPTIONS)
      if (raw !== "") values[command.id] = raw
    }
    cachedEffectiveSet = buildEffectiveShortcuts(COMMANDS, values)
  }
  return cachedEffectiveSet
}

function rebuildCommandHandlers(): void {
  commandHandlers.clear()
  for (const getHandlers of registeredOwners.values()) {
    for (const id of Object.keys(getHandlers())) {
      commandHandlers.set(id, () => getHandlers()[id])
    }
  }
}

export function registerCommandOwner<O extends CommandOwner>(
  owner: O,
  handlers: OwnerHandlers<O> | (() => OwnerHandlers<O>)
): () => void {
  const getHandlers: () => Readonly<Record<string, CommandHandler>> =
    typeof handlers === "function" ? handlers : () => handlers
  registeredOwners.set(owner, getHandlers)
  rebuildCommandHandlers()
  return () => {
    if (registeredOwners.get(owner) !== getHandlers) return
    registeredOwners.delete(owner)
    rebuildCommandHandlers()
  }
}

export function setShortcutRecording(active: boolean): void {
  recording = active
}

export function resetShortcutListenerForTests(): void {
  registeredOwners.clear()
  commandHandlers.clear()
  recording = false
  cachedEffectiveSet = null
}

function isContentEditableElement(element: Element): boolean {
  if (element instanceof HTMLElement && element.isContentEditable) return true
  for (let current: Element | null = element; current; current = current.parentElement) {
    const attr = current.getAttribute("contenteditable")
    if (attr === null) continue
    const normalized = attr.toLowerCase()
    if (normalized === "false") return false
    if (normalized === "" || normalized === "true" || normalized === "plaintext-only") return true
  }
  return false
}

function tagControlKind(element: Element): ControlFocusKind | null {
  if (element instanceof HTMLButtonElement) return "button"
  if (element instanceof HTMLAnchorElement && element.hasAttribute("href")) return "link"
  if (element instanceof HTMLOptionElement) return "option"
  if (element.tagName === "SUMMARY") return "summary"
  if (element instanceof HTMLInputElement) {
    const type = element.type.toLowerCase()
    if (type === "checkbox") return "checkbox"
    if (type === "radio") return "radio"
    if (type === "range") return "slider"
    if (type === "button" || type === "submit" || type === "reset" || type === "image" || type === "file") {
      return "button"
    }
  }
  return null
}

function isFieldElement(element: Element, role: string | null): boolean {
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true
  if (element instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase())
  return (role !== null && FIELD_ROLES.has(role)) || isContentEditableElement(element)
}

export function readFocusContext(target: EventTarget | null): FocusContext {
  const element = target instanceof Element
    ? target
    : document.activeElement instanceof Element
      ? document.activeElement
      : null
  if (!element) return { inField: false, controls: [] }

  const role = element.getAttribute("role")?.trim().toLowerCase() ?? null
  const inField = isFieldElement(element, role)
  const controls: ControlFocusKind[] = []
  const addControl = (kind: ControlFocusKind | null) => {
    if (kind !== null && !controls.includes(kind)) controls.push(kind)
  }

  addControl(tagControlKind(element))
  if (role !== null) addControl(ROLE_TO_CONTROL.get(role) ?? null)
  if (controls.length === 0 && !inField) {
    const ancestor = element.closest("a[href], button, summary")
    if (ancestor) addControl(tagControlKind(ancestor))
  }

  return { inField, controls }
}

function isElementVisible(element: Element): boolean {
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility()
  }
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (window.getComputedStyle(current).display === "none") return false
  }
  return true
}

export function isOverlayOpen(): boolean {
  for (const element of document.querySelectorAll(OVERLAY_SELECTOR)) {
    if (isElementVisible(element)) return true
  }
  return false
}

export interface AttachShortcutListenerOptions {
  readonly getPlatform?: () => Platform
  readonly getOnTorrentList?: () => boolean
}

export function attachShortcutListener(
  options: AttachShortcutListenerOptions = {}
): () => void {
  const getPlatform = options.getPlatform ?? (() => (isMac ? "mac" : "other"))
  const getOnTorrentList = options.getOnTorrentList ?? (() => false)

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || recording) return

    const effectiveSet = getEffectiveShortcuts()
    if (effectiveSet.isEmpty) return

    const resolution = resolveShortcutAction({
      event,
      context: {
        platform: getPlatform(),
        onTorrentList: getOnTorrentList(),
        focus: readFocusContext(event.target),
        overlayOpen: isOverlayOpen,
        recording,
      },
      effectiveSet,
      canRun: (commandId) => commandHandlers.get(commandId)?.()?.canRun() ?? false,
    })

    if (resolution.kind === "none") return
    event.preventDefault()
    if (resolution.kind === "run") {
      commandHandlers.get(resolution.commandId)?.()?.run()
    }
  }

  window.addEventListener("keydown", onKeyDown)
  return () => {
    window.removeEventListener("keydown", onKeyDown)
  }
}
