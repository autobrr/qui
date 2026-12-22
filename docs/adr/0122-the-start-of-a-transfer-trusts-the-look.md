---
status: accepted
date: 2026-12-09
---

# The start of a Transfer trusts the look

qui kept a record of its own writes to each instance: which torrents each write touched, for at most 16,384 torrents of an instance. A start that followed a Transfer preview planned again when the record named a torrent of the Transfer, and a start from the dialog read the source again when qui wrote during its plan. Each place in qui that writes to qBittorrent had to report to the record. Each review round on PR #5132 found one more write that reported nothing, and the record missed each change made outside qui. Issue #5140.

The start now checks nothing. It takes the look as it is, saves the Transfer, and sends no request to qBittorrent. The check of the plan is the one that a Transfer runs when it is next up (the ADR "A Transfer checks its plan when it is next up"). The record of the torrents that qui wrote to is removed. qui keeps a plain count of its writes to each instance for one use: a Transfer preview that qui refused gets one new look at the start when the count moved since the look.

## Considered options

- **Compare the look with qui's copy of the instance at the start.** Rejected: it covers only the time between the look and the start, and a Transfer can wait for hours in the queue after that. It also needs a rule for how old the copy may be, and it makes each waiting Transfer plan again when any torrent arrives.
- **Plan in full again at the start.** Rejected: 10 to 24 requests more for each Transfer of a rule, changed or not, and nothing for the wait in the queue.
- **Keep the record of writes.** Rejected: each write has to report itself, and each review found one that did not.

## Consequences

- Between the look and next up, nothing checks the plan. A Transfer that qui saved with an old plan costs nothing until it is next up.
- Before this decision, a rule run that found its look out of date looked again, and showed "did not start" in the activity of the rule when the new look refused the Transfer. Now the Transfer starts, and a refusal shows as a failed Transfer when it is next up.
- A rule run that moves a torrent and then sends it can start the Transfer while qBittorrent still moves the torrent. When the Transfer is next up during that move, it fails with that reason and waits for Retry. Before this decision, the run skipped the torrent until its next run.
- A write that forgets to add to the count costs one new look of a refused Transfer, and nothing else.
- Code that makes a write report which torrents it touched, or that checks the look at the start, reverses this decision and needs a new ADR.
