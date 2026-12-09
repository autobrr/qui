---
status: accepted
date: 2026-12-08
---

# A Transfer checks its plan when it is next up

A Transfer is planned when qui looks at it, saved at the start, and run when it is next up in the queue of its Transfer source. In a Transfer batch that can be hours later, and the source can change in between. A Transfer that was next up read its torrents again and failed when one of them had moved or left, and the user pressed Retry, which planned it again. It did not look for new cross-seeds, so a cross-seed that arrived after the look stayed on the source. Issue #5140.

A Transfer now checks its plan when it is next up, before it changes anything. It walks its Shared-file group again and compares the torrents, their save paths, and their categories with the plan. When they differ, it plans again from its request, one time. A new cross-seed that it cannot take stays on the source and never makes the Transfer fail.

## Considered options

- **Fail the Transfer and let the user press Retry.** Rejected: a Transfer batch can wait for hours, and a rule does not start a torrent again while its failed Transfer waits for the user.
- **Plan in full for each Transfer that is next up.** Rejected: 10 to 24 requests more for each Transfer, changed or not. The walk costs no plan while the source does not change.
- **Let a new cross-seed that cannot move stop the Transfer.** Rejected: qBittorrent often still checks a cross-seed that was just added, and such a Transfer runs today.
- **Plan again on each run of a Transfer.** Rejected: after a restart or a temporary failure, files of the first plan can be on the target.
- **Plan each Transfer of a batch only when it is next up.** Rejected for now: the dialog could not say before the start which torrents a batch skips.

## Consequences

- A Transfer can move a torrent that its summary did not name: a cross-seed that arrived while it waited. The log names it.
- A new plan that is refused shows as a failed Transfer with the reason of the refusal. A rule does not start the torrent again while the failed Transfer waits for the user.
- Code that plans a Transfer again after its first step that writes reverses this decision and needs a new ADR.
