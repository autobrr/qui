---
status: accepted
date: 2026-12-16
---

# A benchmark LOOK counts only after fresh runs repeat it

The check `Benchmarks against the merge base` judges about 250 rows on a pull request with benchstat's Mann-Whitney U-test at alpha 0.05 (ADR 0093). At alpha 0.05, roughly a dozen rows differ by chance on each run. On a jumpy benchmark that chance difference can cross the 10% limit, label the row `LOOK`, and fail the pull request. On pull request #5367 (workflow run 49659935017), three attempts on the exact same two commits produced three different verdicts:

- Attempt 1 read `LOOK` on crossseed `BenchmarkWebhookCheck/20000_torrents/no_match/full_scan` (+14.7%, p=0.043).
- Attempt 2 read `LOOK` on the `50000` `held_title` and `held_show` `full_scan` rows (+17%, p=0.043 and 0.035), and on an automations `B/op` row.
- Attempt 3 read 0 `LOOK`.

Before a `LOOK` row counts, `benchcompare` now measures that sub-benchmark again with at least as many fresh runs as its first measurement (`-count`, or its `-runs` value), with the two sides in turns. It judges the fresh samples alone and never pools them with the first runs. A row stays `LOOK` only when the fresh runs read `LOOK` too. Otherwise it takes the fresh runs' label (`OK`, or `CAN'T TELL` if the fresh runs are too noisy for a long operation), and its note records that the first runs read `LOOK`. `report.md` and the drift reports show both results.

Confirmation runs share the command's `-timeout` budget. If the time limit cuts confirmation short before the fresh runs finish, or if confirmation hits a build or per-run timeout error, the row stays `LOOK` so the check fails safe. The same confirmation runs in both the pull request check (`compare`) and the weekly drift job (`drift`), so chance `LOOK` rows do not open spurious `bench-drift` issues either. Even when fresh runs clear a `LOOK`, `drift` still proposes no newer starting commit for that benchmark.

## Consequences

- Partly supersedes ADR 0093 (the "What is real" rule). The limits, units, benchmark selection, starting commits, approval check, `.bench.json`, `-benchtime`, and workflow time limits of ADR 0093 stay unchanged.
- A regression right at a limit must show twice, so the check catches it less often. A regression well past the limit shows both times.
- Chance `LOOK` rows from a single noisy draw clear automatically without rerunning the entire workflow, while leaving both results in `report.md` so flaky benchmarks stay visible.
- Confirmation runs only for the sub-benchmarks that read `LOOK`, after every benchmark finishes its initial runs, so confirming one row never starves another benchmark's initial measurement.

## Considered options

- **A stricter alpha or a multiple-testing correction such as Holm.** Rejected: a Holm correction across about 250 rows needs p below about 0.0002, which the Mann-Whitney U-test on 10 runs per side reaches only when the two sides do not overlap at all, hiding most real regressions. A stricter alpha alone has the same cost.
- **A longer `-benchtime`.** Rejected: it slows down every benchmark on every pull request, including quiet rows that never flag `LOOK`, and still does not rule out runner-level scheduling jitter during a single measurement window.
- **Pooling the first and fresh samples.** Rejected: collecting more runs only after seeing `p <= 0.05` is optional stopping, which inflates the false-alarm rate because the first runs already selected an extreme draw. Judging the fresh samples alone keeps the two tests independent.
