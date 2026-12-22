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

## Amendment 2026-12-19: an add that Skip recheck refuses holds the release on the instance that refused

A season pack add that Skip recheck refuses, for an incomplete pack or for a Fix tag, starts a hold of its own. Before, the refusal started no cooldown, and each RSS run tried the pack again and saved one more Skipped Season pack run while the pack was in the feed. The hold ends when its cause ends: after 12 hours, when the Usable episodes of the release grow, or when the user turns Skip recheck off. It counts only for a Trigger that adds to the instance that refused. The refusal comes from the files of that instance: another instance can hold the same episodes with no Fix tag, and it adds the pack with no recheck. A plain cooldown of the release was rejected. It kept a pack waiting for up to 12 hours after the user turned Skip recheck off, and it held the pack on an instance that could add it.

## Amendment 2026-12-22: a release cooldown leaves out the instances that Skip recheck holds

While Skip recheck holds the release on one instance, the add gets only the other target instances. The release cooldown now compares the Usable episodes of those instances alone, when a failure starts it and when a Trigger asks. Before, the ask counted the held instance too, so the episodes always looked like they grew, and each RSS run saved one more Failed Season pack run. An instance whose hold ends was not part of that failure, so the next Trigger tries it, also when it holds no more episodes than the others. A failed add of RSS, Library Scan, or completion ends the Skip recheck holds of the instances that it got, so an instance that comes back and fails is tried one time, not on every run. autobrr's apply and an interactive apply leave the holds as they are. A refusal by Skip recheck ends the release cooldown that an earlier failure started, because its count can come from the instance that is now held. The next Trigger tries the other instances one time, and a failure starts a cooldown with their count. Counting every target instance on both sides was rejected: new episodes on the instance that failed would not end the wait while the held instance holds more.
