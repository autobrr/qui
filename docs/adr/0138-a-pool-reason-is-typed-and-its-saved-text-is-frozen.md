---
status: accepted
date: 2026-12-26
---

# A Pool reason is typed, and its saved text is frozen

A Pool member and its files save why they are in their status, and qui reads that after a restart to pick the next step. The value was plain error text that Go and SQL compared by wording, so a reworded message could change what a pool does. [Issue #5579](https://github.com/autobrr/qui/issues/5579).

One type in the models package now turns the saved text into a Pool reason and back. The saved sentences of the known reasons are fixed identifiers. Any other text is a diagnostic that starts no action by itself. Log wording is separate and can change.

## Considered options

- **A new column for the reason.** Rejected. Existing rows still need the same reading of old text, once in a migration for each database. An earlier version would not write the column, so the two columns could disagree after a downgrade. Nothing that the pool must decide is missing from the saved text.
- **Short codes in the same column.** Rejected. An earlier version does not know them and would treat a safety pause as an ordinary stop.
- **Read all members and filter them in Go.** Rejected. The update that claims the download slot must remain atomic, and the lookup for rechecks runs up to ten times a second.

## Consequences

- Keep the saved sentences stable for both old and new readers.
- A new reason that changes a decision needs an entry in the type. Free text is not enough.
- Code outside the type that compares saved text reverses this decision and needs a new ADR.
