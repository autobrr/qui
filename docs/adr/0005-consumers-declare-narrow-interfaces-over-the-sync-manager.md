---
status: accepted
date: 2026-09-17
---

# Consumers declare narrow interfaces over the sync manager

The qBittorrent sync manager stays one concrete type. A package that needs to fake it in a test declares its own unexported interface, with at most five methods, over the methods one flow calls. The interface exists only when it has two adapters at merge time: the sync manager and a test fake. Production fills the field from the concrete sync manager in the constructor. No method branches on a nil interface field to pick between the two. Consumers with no test fake hold the concrete type. Issue #2745.

## Considered options

- **One interface over the whole sync manager.** Rejected: the torrents handler calls 55 distinct methods and the automations service 22, so the interface would mirror the type and nothing could fake it.
- **Nil-checked function fields with forwarders**, as the orphan scan service had. Rejected: every new faked method costs a field, a forwarder, and a nil check, and production and tests take different branches.
- **A test-only constructor that fills the interfaces**, as the torrents handler had. Rejected: same dual path, and the production constructor left the fields nil.
- **A route-group split of the torrents handler.** Rejected: a structural change to make an interface fit, not a fix for how the handler is tested.
- **A read interface for the automations service's own reads.** Rejected: no test fakes them, so the seam would be hypothetical.

## Consequences

- Prior art that already follows this: the SSE stream manager's `syncProvider` (4 methods) and the backup service's `backupReader` (5). The cross-seed Service reads through an interface of the methods it calls, over the cap, as the ADR on the cross-seed constructor (#4633) says.
- The settle module reads and sends through `settleSync` (5 methods): the torrent list, the bulk actions, the file list and piece states for the linked-file check, and the recheck right after an add.
- The partial pool reads and sends through `partialPoolSync`, which has a cap of 6 methods: the torrent read, the lookup of a torrent by any of its hashes, the file lists, the bulk actions, the wait for a torrent right after an add, and the recheck right after an add. The two add methods came with #4769, and the sync owner left with #5393. A split under 5 needs a second interface field on the partial pool, filled in about 76 test setups, and changes nothing for users.
- The orphan scan service reads through `syncReader`, `clientReadiness`, `instanceReader`, and `lastRunReader`. The automations hardlink, missing-files, skipped-files, season pack, and file overlap checks read through `filesReader`. The torrents handler adds, downloads, and resolves content through `torrentAdder`, `torrentDownloader`, and `torrentContentResolver`.
- A change that adds a sixth method to one of these, adds an interface without a test fake, or adds a nil-check forwarder reverses this decision and needs a new ADR.
