---
sidebar_position: 14.6
title: Keyboard shortcuts in qui
sidebar_label: Keyboard Shortcuts
description: Set keyboard shortcuts to open pages and instances and to run torrent actions in qui, view fixed keys, and sync your shortcuts across browsers.
---

# Keyboard Shortcuts

You can set keyboard shortcuts to jump straight to pages and qBittorrent instances, and to run torrent actions such as **Pause** or **Set Location** on the selected torrents, without opening the [command palette](./command-palette.md) or reaching for the mouse.

Three keys work from the start: **Delete** and **Backspace** open the delete dialog, and **F2** opens **Rename Torrent**. Every other command starts with no shortcut. Open **Settings › Keyboard shortcuts** in qui for the full list of commands and fixed keys.

## Set a shortcut

1. Open **Settings › Keyboard shortcuts**.
2. Expand the group you want (**Navigation**, **Instances**, or **Torrent actions**).
3. Select **+** on a command row (or press Enter or Space while **+** is focused).
4. Press the key or key combination you want to use.

The shortcut saves immediately and works across qui right away. Your shortcuts are stored in your client settings and sync across your browsers.

- **Add more than one key:** select **+** again on the same row to add a second shortcut.
- **Replace a key:** select an existing shortcut on a row and press the new key.
- **Remove a key:** select **×** next to the shortcut you want to remove (or move to it with Tab and activate it).
- **Cancel recording:** press **Escape**, select **Cancel**, or press **Tab** to leave the field without changing anything.

## Find a command or a key

Type in the search field at the top of the list. It finds a command by its name, its group, where it works (such as "torrent list"), or its keys. On an **Instances** row it also finds the instance name and the position, such as "Open instance 1".

- Type a key the way qui shows it (**⌘K**) or spell it out: "cmd k" and "ctrl+k" both find the command palette. English key names, such as "page down", work in every language.
- Each word you type must match the start of a word: "dash" finds **Open Dashboard**, "board" does not. In Chinese and Japanese, a word matches anywhere in a name. Case and accents do not matter.
- While you search, each group with a match opens and shows only its matching rows. The group header counts them, such as "2 of 10".
- A row that you change stays in the list until you leave it, even when it no longer matches.
- Clear the field to get your groups back the way you left them.

## Move a key from another command

Each key belongs to only one command. When you record a key that another command uses, qui asks **Move it here?**. Select **Move it here** to take the key from every other command and give it to this one, or **Cancel** to change nothing.

A key that is not active is struck through. The line under its row names the command that uses the key and ends in **Move it here**, which asks the same question.

## Reset shortcuts

- **Reset one command:** a changed command has a dot after its name. Select the dot, then **Reset to default**.
- **Reset every command:** select **Reset all** at the top of the list. qui asks before it resets anything.

A reset gives a command back its default keys. A default key that you removed comes back too, such as **Backspace** on **Delete**. Most commands have no default key, so a reset leaves them with none.

## Torrent actions

A torrent shortcut acts on the selected torrents. A key opens the same dialog as the menu, so **Delete** always asks before it deletes, and **Force Recheck** asks when more than one torrent is selected.

- With no torrent selected, the key does nothing.
- **Rename Torrent** needs exactly one selected torrent, on the page of one instance.
- **View Details**, **Search Cross-Seeds**, and **Add Cross-Seed Manually** need one selected torrent by key. In the menu, they use the torrent you right-click, even if you select several.
- **Cancel scheduled delete** has no key until you give it one. The key does something only when a selected torrent has a scheduled delete.
- In **Select all** mode, the key acts on the same torrents as the bar above the list, without the ones you left out.
- On a phone, a key acts on the selected cards, or on the card that you swiped open.

The right-click menu and the bar above the torrent list show the first key of each action, beside the menu entry or in the tooltip of the button, and follow your changes right away. When touch is the main input of your device, they show no keys.

## Cross-platform keys

When you record a shortcut with **Cmd** on macOS or **Ctrl** on Windows and Linux, qui stores it as a platform-neutral shortcut. A shortcut recorded as **Cmd+E** on macOS appears and works as **Ctrl+E** on Windows and Linux.

## Keys that cannot be recorded

- **Browser and system keys:** shortcuts reserved by your browser or operating system, such as **Ctrl+T** or **Cmd+W**, never reach qui while recording.
- **Fixed keys:** qui keeps thirteen built-in keys fixed, including **Cmd/Ctrl+K** for the command palette and the navigation keys on the torrent list. Expand **Fixed keys** in **Settings › Keyboard shortcuts** to view the full list and where each key works.
- **Input methods and AltGr:** turn off IME composition to record a key. Dead keys and AltGr combinations type characters and cannot be saved as shortcuts.

## When shortcuts stay quiet

Shortcuts do not run while you type in a text field, except navigation shortcuts with **Ctrl**, **Cmd**, or a function key (while keeping standard text editing keys). A torrent action never runs in a text field, and it does nothing while focus is inside the details panel. Shortcuts also stay quiet while a dialog, menu, popover, or the command palette is open, and when a key is not assigned to any command it passes through to the browser unchanged.
