---
status: accepted
date: 2026-11-30
---

# A file list read takes its options as one value, and a write after an add waits in its own step

A caller that reads file lists gives the sync manager one `FileListRead` value in the call: the freshness, the fetch limit, the retry after an add, and whether a failed fetch returns its error. A caller that writes right after an add first calls `AwaitAdded`, or calls `RecheckAdded` for a recheck. No file list read and no write takes an option from the request context. This extends ADR 0048 from the torrent list to file lists. Issue #4634.

Before this decision, seven context flags carried these options. Nothing failed when a caller forgot one, and a flag reached every call below the one that set it. The post-add flag also made the wait ignore the caller's cancel, so a cancelled transfer sent a recheck to its target while it rolled back.

## Considered options

- **Put the after-add option on each write.** Rejected: `BulkAction` and about 20 edit methods would take a new argument at every call, for a wait that a handful of callers need.
- **A writer type for the torrents of an add, with one method per write.** Rejected: each consumer interface would declare a second copy of the writes that it uses.
- **Keep the wait detached from the caller's cancel.** Rejected: the write that follows uses the cancelled context and fails anyway, except the recheck, which went out during a rollback.

## Consequences

- The freshness has four constructors, and a max age exists only for a read by age.
- The wait after an add honours the caller's cancel. A caller that must finish after a cancel detaches its own context, as the cross-seed adder does.
- A file list option or a wait option that travels in the request context reverses this decision and needs a new ADR.
