---
status: accepted
date: 2026-12-11
---

# A Shortcut runs a Command from one list, and every torrent action is on that list

Keys in qui were fixed, and the right-click menu, the bar above the torrent list, and the phone action sheet each held their own entries. Now one module holds a closed set of Commands, one listener turns a key press into a Command, and the user sets the Shortcuts in Settings.

The compiler fails on a Command without a name, a group, a place, or code, and on a Bulk action without a Command. A phone action without a Command does not compile. Lint fails on a key listener outside the listener module. Lint fails on an entry of the right-click menu, the queue submenu, or the bar above the list that has click code of its own.

## Consequences

- This ADR replaces one consequence of ADR 0049. The Torrents page now owns the Copy entries, the cross-seed tools, and View details, so a key runs them while no menu is open. External programs stay on their surface.
- Every torrent action Command acts on the one live Action target of ADR 0049, and no surface passes a target. View details, Search cross-seeds, and Manual cross-seed keep the right-clicked row in the menu.
- A Command whose owner says that it cannot run does nothing, and its key does not reach the browser.
- An entry built from user data, such as one category, is not a Command.
- No press belongs to two Commands, and a taken key moves on confirm.
- Today's thirteen keys stay fixed, with their own listeners. No Command can take one of them.
- Shortcuts are Client settings, one for each changed Command, so the server knows nothing about Commands.

## Considered options

- **Conflicts allowed, with a warning.** Rejected because the user must learn which Command wins.
- **A condition on each Shortcut that the user edits**, as code editors have. Rejected because each row needs a second line and a condition builder.
- **Today's keys as Commands in the first version.** Left for later because it rewrites twelve listeners for keys that few users change.
- **A grey palette row for an action that cannot run.** Rejected because a row that does nothing needs a reason and a state of its own.
- **A row that goes back when its save fails.** Rejected because the client settings module keeps a failed write and sends it again, so the row would change a second time.
