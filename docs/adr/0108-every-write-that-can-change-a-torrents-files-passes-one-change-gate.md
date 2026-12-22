---
status: accepted
date: 2026-11-30
---

# Every write that can change a torrent's files passes one change gate

Each place in qui that wrote to qBittorrent checked holds on its own, and several forgot: category edits, preference saves, backup restore, automations at write time, file priority, and the Client proxy. A Share heard only about deletes, moves, and file renames.

We put one change gate in the sync manager. Every write that can change a torrent's files, category, or Auto TMM names its change and its actor. From one description of the change, the gate refuses a held torrent, ends the Shares whose files the change can move, delete, or rename, and runs the folder cleanup. The Transfer or the Share that holds a torrent proves it with a hold owner, which only the transfer and share packages can build. One lock for each instance, shared by writes and taken alone by the start of a Transfer or a Share and by a Transfer that saves a new plan when it is next up, closes the window between the check and the write. The Client proxy, which forwards raw requests, parses each write route into the same change and asks the same gate; a route test fails on a write route that it does not know.

## Considered options

- **A check in each caller.** Rejected: nothing failed when a caller forgot it, and six callers did.
- **A gate around the go-qbittorrent client.** Rejected: the Client proxy never calls the client, so its writes would pass around the gate.

## Consequences

- A Transfer or a Share holds its torrents against every writer, and a file priority change on a held torrent is refused.
- A category change or Auto TMM on that can move the files of a Share's torrent ends the Share first, from every path. A change that moves nothing, such as a move to the folder that the torrent is already in, no longer ends it.
- A background writer skips a held torrent: an automation acts on the rest of its batch and leaves the held torrent out of its activity, and a backup restore records it as an error of its step.
- When nothing is held on an instance and no Share is active there, the gate sends qBittorrent no extra request.
- A Transfer or a Share that starts while a write to its instance is in flight waits for the write. When a write finished on the instance after the start read its torrents, the start reads them again under the lock, and plans again when one moved or, for a Share, when a file was renamed. Otherwise the lock covers only the database insert. Two writes never wait on each other, and a write waits behind a start that waits. A write by the owner of a hold takes no lock, so a Share that ends inside the gate does not wait for a start, and a Share start never waits for the lock while it holds the lock of the Share service.
- forbidigo refuses the hold reads of the transfer store outside the transfer package, the gate, and the read-time filter of automations, and refuses the hold owner constructor outside the transfer and share packages.
- The gate lands in steps under #4786: the writes to named torrents first, then category edits and deletes, preference saves, the lock, and the Client proxy.

## Amendment 2026-12-09: a Transfer start no longer reads its torrents again

A Transfer start that waits for a write in flight no longer reads its torrents again under the lock. It saves its plan, and the Transfer checks the plan when it is next up (ADR 0122, "The start of a Transfer trusts the look"). A Share start still reads its torrents again when a write finished after its read.
