---
status: accepted
date: 2026-09-18
---

# Torznab search passes are one gatherer with an injected usable predicate

A cross-seed search runs a Torznab primary pass and its retries: the yearless retry, the TV year pass (ADR 0072), the title retry after a tag-sourced ID primary, the alternate-title pass, and the alternate connector-spelling pass. All of them run from `SearchGatherer.Gather` in `internal/services/crossseed/search_gather.go`: the yearless retry is `gatherRun.retryWithoutYear`, and the other retries are blocks in `gatherRun.retryUnsatisfied`. The gatherer takes three functions: `Search` for one pass, `IDCapIndexers` for the ID-capable indexer set, and a `Usable` predicate that says whether a result would survive matching. It decides retries with that predicate and never parses or classifies a title itself. It returns the merged results and the covered indexer IDs as separate outputs. Issue #2747.

## Considered options

- **An interface over `jackett.Service`.** Rejected: the fake has to drive the completion callbacks, and two methods serve one caller. A struct with function fields is the whole seam.
- **The gatherer calls the matcher on `Service`.** Rejected: it ties this change to the matcher extraction and lets matching rules grow inside the gatherer. The caller closes the matcher into the predicate once per search.
- **Return the unsatisfied indexer set.** Rejected: nothing after the passes reads it.
- **A per-indexer yearless retry.** Rejected: dropping the year fires on nearly every movie and has low per-indexer value, so the pass stays gated on the whole search (PR #2400).

## Consequences

- A new retry pass is one block in `gatherRun.retryUnsatisfied` and one row in `TestGatherSearchResults`. The test drives the pass sequence with a recording fake and no HTTP server.
- The covered set never includes an indexer that failed or was rate limited, so the per-indexer search history never stamps it as searched (#2217).
- A change that makes the gatherer classify titles, merges the covered set with the usable set, or turns the yearless retry into a per-indexer retry reverses this decision and needs a new ADR.
- The yearless retry is gated on the whole search and re-queries only the indexers that searched by title: an indexer that searched by ID received no year in the primary pass, so the retry would repeat its request. This narrows the targets by query kind, not by usable result, so it is not a per-indexer retry. Issue #3306.
- A `depguard` rule in `.golangci.yml` reports an import of `github.com/autobrr/rls` or `github.com/autobrr/qui/pkg/releases` in `search_gather.go`, so the gatherer cannot import a release parser. Issue #3229.
