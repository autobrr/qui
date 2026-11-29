---
status: accepted
date: 2026-11-29
---

# A failed season pack waits out one Season pack cooldown that the season pack add owns

The season pack add records each failed add and answers whether a pack may be tried, with one identity for both, so the ask and the record cannot key differently. A failure from the held episodes holds the release as qui reads it, on every instance, for 12 hours, or until its Usable episodes grow. A failure from the torrent's own files holds only that torrent, so a good copy from another tracker is still tried. A torrent with no playable episode files is held for good. A torrent on the cross-seed blocklist of every eligible instance is skipped before the add, with no record. RSS, Library Scan, and completion wait. autobrr's check and apply do not, because the check counts Usable episodes live. An interactive apply does not, because it is the user's own choice. The records live in their own table.

## Considered options

- A key from the name text, as in the old `packfail:` rows in the cross-seed search history. A tracker that restyles one token, such as `DD+ 5.1` for `DDP5.1`, gave another key, and the pack was tried every hour.
- A check in each Trigger. Three Triggers wrote the record and never read it.
- The Library Scan **Cooldown (minutes)** setting for packs that Library Scan finds. One wait for every Trigger is simpler to explain.

## Consequences

- A new Trigger that diverts into a season pack add waits without code of its own.
- The upgrade deletes the old rows, so a pack that was waiting can be tried one more time.
- A pack that autobrr's apply could not add can be tried again by autobrr at once, because only the automatic Triggers read the cooldown.
