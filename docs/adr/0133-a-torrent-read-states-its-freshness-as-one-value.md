---
status: accepted
date: 2026-12-21
---

# A torrent read states its freshness as one value

A caller that reads the torrents of an instance tells the Sync manager how fresh the answer must be, as one `TorrentFreshness` value: cached, riding the syncs, by a maximum age, or fresh. Three reads take it: the references that match a filter, the reference for each hash, and the rows. One step, `torrentSnapshot` in `internal/qbittorrent/torrent_read.go`, turns the freshness into the Sync snapshot that answers. It alone knows what to do after a sync that named a new torrent without its data. This extends ADR 0048 and ADR 0105 to the torrent reads. Issue #5393.

Before this decision, eight method names carried the freshness, and nothing at the call site said which rule a name had. The reads also treated a sync that left a torrent out in three ways: one kind synced again, one did not check, and one failed. On qBittorrent before 5.3, the Partial pool could take such a list as the whole truth and drop a Pool member whose torrent was still there.

## Considered options

- **One read for every result.** Rejected: the rows, the proof that only a fresh read returns, the page of a Torrent view (ADR 0048), and a Sync snapshot that a sync event hands to its reader are different results. With one result type, each caller carries the parts of the others.
- **The retry inside each sync of the sync owner.** Rejected: the syncs that the stream and an add drive would send two update requests back to back, and ADR 0096 keeps them at one for each 2 seconds.
- **No way to take the sync owner outside the package.** Rejected: some callers start or await a sync and read no torrents. A sync trigger that stays reachable can be combined with a cached read again, so a private owner does not hold the rule. A lint rule does.
- **Two booleans for the freshness, as in the Torrent view.** Rejected: they allow a combination that means nothing.

## Consequences

- Only the constructors build a freshness, and a maximum age exists only for a read by age. The zero value is cached, so a caller that says nothing never waits for a new sync of an instance that has synced.
- A read that waits for a sync does not answer from a Sync snapshot that left a torrent out. It syncs once more, and fails when the full update left a torrent out too. A read that waits for no sync answers from the snapshot as it is. That is a cached read, a read that rides the syncs, or a read by age whose last sync is young enough. The one exception is the check of a selection in the Torrent view, which syncs again.
- The Partial pool decides that a torrent is gone only from a fresh read.
- The proof of a fresh read stays its own read, and the Torrent view keeps its two freshness fields.
- The old method names still exist and call the new reads, so every caller has the same rules today. Tickets #5416 to #5419 move the callers, and #5420 removes the names and adds the lint rule for the sync owner. Until then, a caller can still combine a sync with a cached read by hand.
- A new read whose name carries its freshness reverses this decision and needs a new ADR.
