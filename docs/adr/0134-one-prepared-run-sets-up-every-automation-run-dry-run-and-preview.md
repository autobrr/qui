---
status: accepted
date: 2026-12-21
---

# One Prepared run sets up every automation run, dry run, and preview

A user trusts the preview and the Dry run of an Automation rule to show what the live run will do. Three entry points ordered the same setup steps by hand: the live run with the Dry run, the delete preview, and the category and tag preview. A step that one of them left out made the preview show other torrents than the run reached. For example, when qui could not read the instance, the live run stopped with an error, and the preview went on and showed a list. Issue #5396.

Every live run, Dry run, and preview now opens one Prepared run, `openRun` in `internal/services/automations/prepared_run.go`, and states its Run kind. The Prepared run splits off the claimed torrents, decides and reports the skips, reads the instance, orders the rules, builds the facts and the free-space ledgers, reads the files that a delete rule needs, and builds the Rule scope. The order of the steps exists one time. Each difference between the Run kinds is a value in one table, `runOptions.policy()`: whether a skip goes to Activity or into the answer, the Skip window, the Scheduled deletes, a measured or a reused folder usage, the "All eligible" view, the stop on an empty instance, and the one Action that a preview keeps.

## Considered options

- **One setup function for the three entry points, and the shared evaluation context as before.** Rejected as the end state: each caller must still set the current rule before it evaluates a Condition, and a caller that forgets reads the ledger and the Rule groups of another rule.
- **A token for the entered rule over the shared context.** Rejected: a token of one rule reads the state of the rule that was entered last.
- **A package of its own for the evaluator and its state, so that the compiler hides the fields.** Rejected: it moves the evaluator, the field table, the ledger, and the Rule groups, for a guarantee that a lint rule gives.
- **Two calls, start and prepare, so that the caller records the skips between them.** Rejected: it puts an order back at each caller.

## Consequences

- A step that every run needs goes into the Prepared run. A difference between the Run kinds goes into its table, where the `exhaustive` linter asks for each kind.
- The driver of the live run keeps what reads or writes the state of earlier runs: the rules that are due, the run lock, the stamps of the rules that ran, the start of the Skip window, and the writes. The Prepared run stamps the rules that it skips in a live run or a Dry run.
- A live run and a Dry run write the Activity entry of a skip before the next step that can fail. A scheduled run leaves out a skip that it already reported and that did not change, and a run that a person starts always writes it (ADR 0039). A preview returns the skip.
- When qui cannot read the instance, every Run kind fails. No skip for "Local file access" is decided from an instance that qui could not read.
- The rules of a run read their Trackers from the same Sync snapshot as the torrents, so a tracker pattern gives the same result in the preview, in "Run now", and in a scheduled pass.
- `forbidigo` reports a setup step outside the module.
- The Deletion selection (ADR 0027), the Run plan (ADR 0028), and the run session (ADR 0042) keep their modules.
- The evaluation still reads the ledger and the Rule groups of the current rule from a context that all rules of the run share, and each caller enters the rule first. Tickets #5432 to #5436 give each entered rule its own state. Until then, a caller that does not enter its rule reads the state of the rule before it.
