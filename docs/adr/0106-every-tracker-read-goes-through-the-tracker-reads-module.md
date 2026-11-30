---
status: accepted
date: 2026-11-30
---

# Every tracker read goes through the tracker reads module and reports to Tracker health

One module in the qBittorrent package asks qBittorrent for trackers. Each read that it makes reports what it saw to Tracker health, except the reads of the Tracker health pass itself and the list hydration of torrents that no pass has reached. Before this decision, Reannounce read trackers from go-qbittorrent directly, so its reads never reached Tracker health, while the torrent details read did.

## Considered options

- **A plain read for Reannounce, with no report.** Rejected: the Unregistered label and the unregistered-since clock then lag what qui already saw by up to one Tracker health pass, for exactly the torrents that Reannounce watches.
- **Report from each caller.** Rejected: each new caller must remember it, and Reannounce did not.
- **A tracker reads subpackage.** Rejected: it would need the go-qbittorrent client exported again.

## Consequences

- The Unregistered label and the unregistered-since clock can start up to one Tracker health pass (60 seconds) sooner for a torrent that Reannounce checks.
- The reannounce loop of go-qbittorrent is not used; qui keeps the same order and stop rule.
- A forbidigo rule rejects the go-qbittorrent tracker reads outside the module's file. Outside the qBittorrent package, the library is a private field and cannot be reached.
