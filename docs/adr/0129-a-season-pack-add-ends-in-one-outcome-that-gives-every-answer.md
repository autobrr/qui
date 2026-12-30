---
status: accepted
date: 2026-12-19
---

# A season pack add ends in one outcome that gives every answer

A season pack add ended in a reason string. Three tables read the string again: one for the status of the Season pack run, one for the Result reason of the webhook answer, and one for the Season pack cooldown. A fourth reader compared a message to find a torrent with no playable episode files. A reason that a table did not name got that table's default, so a new reason was a Failed run, an `error` answer and no cooldown, and nothing asked whether that was right. ADR 0023 forbids a read of a reason string for control flow.

The add now ends in a Season pack add outcome from a fixed list. Each outcome is declared one time with its reason code, its run status, its Result reason, its cooldown, and whether a qBittorrent client failed. A Library Scan over several instances reads the last one to report the failed add as a result of the instance. A declaration that leaves one out does not compile, as for a Result reason (ADR 0115). The code is written and never read: it is the reason of the Season pack run, of the answer of the Legacy season pack endpoints (ADR 0094), and of a manual assembly. Two outcomes can share a code: an unreadable torrent and a torrent with no playable episode files are both `invalid_torrent`, and only the second is held for good.

The list keeps the answers that the tables gave. A pack with too few Usable episodes at apply time is a Failed run with the reason `drifted`, and the webhook answers `below_threshold`, which is skipped. Both are deliberate. The run tells the user that a pack was not added. autobrr gets the answer of a webhook check below the threshold, and no failure notification.

## Considered options

- Named constants for the reasons, with the three tables as switches. Rejected: the `exhaustive` lint accepts a switch with a `default`, and the repo collapses cases that equal the default, so a new reason falls to a default again.
- The Result reason as the outcome. Rejected: a Season pack run has its own reasons, such as `drifted` and `layout_mismatch`, stored and shown under those names, and a Result reason has no place for a run status or a cooldown.
- Each place that ends the add states its answers. Rejected: one outcome ends the add in several places, and the places drift apart.

## Consequences

- A new outcome is one declaration. No reader changes.
- A change to one answer is one cell, and its pull request says what the user sees change.
- A reworded message cannot change what qui adds.
- The codes are not unique, so an outcome cannot be found again from a stored Season pack run.
