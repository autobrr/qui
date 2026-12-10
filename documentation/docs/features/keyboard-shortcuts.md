---
sidebar_position: 14.6
title: Keyboard shortcuts in qui
sidebar_label: Keyboard Shortcuts
description: Set keyboard shortcuts to open pages and instances in qui, view fixed keys, and sync your shortcuts across browsers.
---

# Keyboard Shortcuts

You can set keyboard shortcuts to jump straight to pages and qBittorrent instances without opening the [command palette](./command-palette.md) or reaching for the mouse.

Every command starts with no shortcut assigned. Open **Settings › Keyboard shortcuts** in qui for the full list of commands and fixed keys.

## Set a shortcut

1. Open **Settings › Keyboard shortcuts**.
2. Expand the group you want (**Navigation** or **Instances**).
3. Select **+** on a command row (or press Enter or Space while **+** is focused).
4. Press the key or key combination you want to use.

The shortcut saves immediately and works across qui right away. Your shortcuts are stored in your client settings and sync across your browsers.

- **Add more than one key:** select **+** again on the same row to add a second shortcut.
- **Replace a key:** select an existing shortcut on a row and press the new key.
- **Remove a key:** select **×** next to the shortcut you want to remove (or move to it with Tab and activate it).
- **Cancel recording:** press **Escape**, select **Cancel**, or press **Tab** to leave the field without changing anything.

## Move a key from another command

Each key belongs to only one command. When you record a key that another command uses, qui asks **Move it here?**. Select **Move it here** to take the key from every other command and give it to this one, or **Cancel** to change nothing.

A key that is not active is struck through. The line under its row names the command that uses the key and ends in **Move it here**, which asks the same question.

## Reset shortcuts

- **Reset one command:** a changed command has a dot after its name. Select the dot, then **Reset to default**.
- **Reset every command:** select **Reset all** at the top of the list. qui asks before it resets anything.

A reset gives a command back its default keys. Commands start with no keys, so a reset command has none.

## Cross-platform keys

When you record a shortcut with **Cmd** on macOS or **Ctrl** on Windows and Linux, qui stores it as a platform-neutral shortcut. A shortcut recorded as **Cmd+E** on macOS appears and works as **Ctrl+E** on Windows and Linux.

## Keys that cannot be recorded

- **Browser and system keys:** shortcuts reserved by your browser or operating system, such as **Ctrl+T** or **Cmd+W**, never reach qui while recording.
- **Fixed keys:** qui keeps thirteen built-in keys fixed, including **Cmd/Ctrl+K** for the command palette and the navigation keys on the torrent list. Expand **Fixed keys** in **Settings › Keyboard shortcuts** to view the full list and where each key works.
- **Input methods and AltGr:** turn off IME composition to record a key. Dead keys and AltGr combinations type characters and cannot be saved as shortcuts.

## When shortcuts stay quiet

Shortcuts do not run while you type in a text field, except navigation shortcuts with **Ctrl**, **Cmd**, or a function key (while keeping standard text editing keys). Shortcuts also stay quiet while a dialog, menu, popover, or the command palette is open, and when a key is not assigned to any command it passes through to the browser unchanged.
