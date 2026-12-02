---
status: accepted
date: 2026-12-02
---

# A webhook check preview has its own read-only address and saves nothing

The qui extension checks every release name on a tracker page with the webhook check. Each check of a season pack whose episodes the user holds saved a Season pack run, so browsing filled Season pack activity. The Webhook check preview answers like the webhook check and saves nothing. It has its own address, `POST /api/cross-seed/webhook/preview`, which needs only `Cross-seed: read`.

We chose an address over a `preview` field in the body of `/api/cross-seed/webhook/check`. qui sets the permission of a request by its route, before it reads the body. A body field would make that route admit read keys and then refuse a read key that leaves the field off, a permission rule that only the handler knows. Both addresses call one webhook check, so their answers cannot drift apart.

The season pack step returns the run that it would save, and one run saver stores every Season pack run. A normal check calls the saver; a preview does not. A `forbidigo` rule forbids `SeasonPackRunStore.Create` outside the run saver, so a new outcome cannot save a run from inside the step.

## Consequences

- Merging the two addresses into one with a body flag breaks the read-only key of the extension, or lets read keys save runs.
- A new season pack outcome returns its run; the lint rule fails on a direct save.
- An older qui answers "not found" to the preview, and the extension shows no name badges until the user upgrades.
