---
status: accepted
date: 2026-12-21
---

# An accepted cancel of a Transfer is final and releases its torrents

A cancel of a running Transfer lived only in memory until the worker saw it. A restart in that gap resumed the copy, and qui could then remove the source torrent of a Transfer that the user had cancelled. The end of a cancelled Transfer also shared one time limit with its remote cleanup. When the cleanup used all of it, qui could not save the end, so the Transfer stayed in Active and its Hold blocked the delete of the torrent, also after a restart. PR #5486.

qui now saves the cancel before it answers the user. From then on, nothing turns the Transfer back: a late save of its progress keeps the cancelled state, and a failure during the cleanup does not replace it. After a restart, qui rolls a cancelled Transfer back and never resumes it. The cleanup has 5 minutes. The save of the end then has its own 30 seconds, and it releases the Hold on the torrents of the Transfer and on the cross-seeds that it left on the source.

When the cleanup cannot finish, qui must either keep the Hold or leave files behind. The user can find and remove files, but cannot delete a torrent that a dead Transfer holds. So that Hold ends when the cleanup ends or runs out of time, and the log tells the user to look for leftovers on both instances.

## Consequences

- A cancel is refused after qui starts to remove the torrents from the source, because qui can then no longer roll the Transfer back. When a permanent failure ends the Transfer first, the cancel answers that the Transfer has ended.
- A retry of a cancelled Transfer starts a new Transfer. The cancelled one stays cancelled.
- A cancel that qui accepts while it cleans up after a permanent failure wins: the Transfer ends as Cancelled, with no failure notification.
- A file change that qui already sent over SSH runs to its answer (ADR 0065), also past the 5 minutes. The Hold ends only after that answer, or after the connection closes.
- A cleanup that runs out of time can leave files or Helper torrents, or a source torrent that qui stopped. A Helper torrent that stays keeps its own Hold.
- After a restart, the cleanup first checks whether another Transfer or a torrent uses the files on the target. When qui cannot tell, it keeps them.
- When the database refuses the save of the end, the Transfer stays unfinished and keeps its Hold until a later try saves it. qui tries again on its own.
- `Store.Save` holds the rule in the database statement, so a new save of the progress cannot undo a cancel. A new statement that writes the state of a Transfer must keep the rule too.
- An older version of qui can finish a cancelled Transfer without its cleanup. The user docs say to wait for the Finished time before a downgrade.
- An Export run of an Automation rule is not covered: its cancel is saved when its worker starts the cleanup, and not before the answer.
