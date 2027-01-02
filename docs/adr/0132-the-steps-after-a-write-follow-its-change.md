---
status: accepted
date: 2026-12-21
---

# The steps after a write follow its Change

After qBittorrent accepts a write, qui has things of its own to bring up to date: the Files cache, Tracker health and Unregistered since, the tracker counts, the cached preferences, the Folder cleanup, and the next sync. Each write of the Sync manager kept its own list of these steps, and the Client proxy kept a second one. The lists drifted. A tracker edit or a stop that a client sent through the Client proxy left Unregistered since as it was, against ADR 0100, and a proxied file priority change left the old file list in the Files cache. Issue #5394.

A write that has such a step names its Change and its Actor, and hands its request to one write path, `runWrite` in `internal/qbittorrent/write_path.go`. The write path reads what it must read before the write (the torrents of the Change and the Folder cleanup snapshot), sends the request, and runs the steps that the kind of the Change states, in one fixed order. The Client proxy uses the same path: it parses the route into a Change, as it does for the change gate of ADR 0108, and its send forwards the raw request. A tracker edit and a stop are kinds of Change too. They skip the gate, because a Hold refuses neither.

Two things follow the Actor and not the Change. On this path, a write of qui schedules a sync and notes the write time that the reads across instances use. A proxied write schedules no sync, apart from the hint after a queued Folder cleanup, and the Client proxy notes the write time for every POST under `torrents/`. Adds do not use this path. An accepted proxied add schedules its own sync (ADR 0096).

When qBittorrent did not accept the write, or its answer never came, only the Files cache step runs. A failed rename drops the cached list, because qui does not know which name the file has. A file list that qui reads again costs one request. An Unregistered wait that starts over without an edit delays a delete that the user asked for.

## Considered options

- **Keep two lists and compare them in a test.** Rejected: the test fails only for a step that someone put in the table.
- **The Client proxy calls the write methods of the Sync manager.** Rejected: the proxy forwards the raw request and the raw answer, and a call through the go-qbittorrent client changes both. ADR 0108 rejected a gate around that client for a related reason.
- **Read the steps out of the sync data, with no word from the writer.** Rejected: the sync data does not say that a tracker list was edited, and ADR 0025 found the same for deletes and moves.
- **A proxied tracker edit also names the tracker URLs.** Rejected: the field names differ between qBittorrent versions, and the URLs carry passkeys. The tracker counts follow a proxied edit at the next Tracker health pass, as before.

## Consequences

- The `exhaustive` linter fails on a new kind of Change that does not state its steps. A new step is written one time for both callers.
- Both callers run the steps of the Change. Some differences stay. The tracker exclusions, the icon fetches, and the immediate change of the tracker counts need the tracker URLs, which only a write of qui names. A write of qui can also show the new state of a torrent before the next sync, and it schedules that sync.
- The request of a proxied write ends only after its steps have run, as a proxied delete and a proxied move already did.
- The Files cache step acts on the torrents of the Change as the write path found them, also for a write to all torrents and for either hash of a hybrid torrent.
- The files-changed notice goes out after a delete and a rename, and not after a Set location or a file priority change.
- When the instance has no Hold and no active Share, the Client proxy forwards most writes that it cannot read, and no step runs for them. It always refuses a delete that it cannot read (ADR 0066).
- Until 2027-01-02, review alone kept callers from running a step by hand.

## Amendment, 2027-01-02

The `forbidigo` rule now guards the write-path helpers and the operations they call. A caller that needs an after-write step states it through the Change. The write path can call the steps directly. Tracker health may forget health and mark trackers edited when it observes a stopped torrent. The Sync manager has two call-site exceptions: calculating tracker counts may remove a hash from the tracker mapping, and reprocessing RSS rules may invalidate the preferences cache. The rule also allows the Folder cleanup trigger to prepare cleanup and the listed test files to call the steps directly.
