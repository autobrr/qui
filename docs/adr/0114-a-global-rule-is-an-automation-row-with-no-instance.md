---
status: accepted
date: 2026-12-03
---

# A Global rule is an automation row with no instance

A Global rule is stored in the automations table with no instance, not in a table of its own, so sort order, the strict JSON check of ADR 0016 and every reader of rules keep one model. Code reads the instance column into a closed type, an instance or Global, at the database boundary, and never uses a number for "every instance". State that a rule keeps per torrent is keyed by instance as well, because one Global rule sees the same torrent on several instances. An instance rule beats a Global rule for every action: each instance's run puts Global rules first where the last rule wins and last where the first match wins, and a delete still wins everywhere. A Global rule cannot use Export to instance or Transfer to instance, because both name one instance. The cost is a nullable column that each query on rules must handle.
