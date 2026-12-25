---
status: accepted
date: 2026-12-05
---

# Every cross-seed run list reads one run history

RSS and Library each kept the results of a run as one JSON value on the run record and drew their own list. Both lists downloaded every result of the last 10 runs, showed an unmatched item as failed, and had no search. One run history now owns Run results: it saves them as rows while the run goes, keeps the counts of each run per Result reason, pages, searches and filters on the server, prunes, and draws the run list and the run dialog. RSS and Library hand it their Run results and the facts of their row, and keep their own run record.

A Result reason is created with its Result class, so a reason without a class does not compile. A depguard rule and an ESLint rule send other code to the run history.

## Considered options

- **One module for every history list in qui.** Rejected: Backups is a table with restore actions, Season pack runs have one row per torrent and nothing to open, and Reannounce activity lives in memory. A module that fits all of them does little for each.
- **Keep the JSON value and filter it on each request.** Rejected: a Library Scan run saves the whole value again after every 25 results, a running run cannot show its results without that rewrite, and the counts are lost when the skipped results are pruned.

## Consequences

- The run lists of the API no longer hold `results`. A client reads them from the results route of a run.
- Run results from before the change are not converted. An older run keeps its counters.
- Dir Scan keeps its own run list. It can join by handing its results to the run history.

## Keep combined Library Scan runs whole

A Library Scan run can span several sources. Run history owns the combined run and its per-source results. Each source contributes to retention, and the last qualifying source determines when the combined run expires. Pruning sources independently changes historical totals. A single global newest-ten list lets a busy client displace a quiet client's history. Keeping the combined run whole costs additional storage and preserves the totals the user originally saw.
