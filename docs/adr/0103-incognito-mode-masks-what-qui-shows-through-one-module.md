---
status: accepted
date: 2026-11-29
---

# Incognito mode masks what qui shows through one module, and a type-aware lint rule holds every screen to it

Incognito mode makes a screenshot of qui safe to share. Until 2026-11, each screen masked its own values: 35 files used 7 methods, more than 20 screens masked nothing, and one torrent or tracker got different fake values on different screens. Nothing failed when a new screen forgot incognito.

One browser module now owns every fake value. Each sensitive field of an API response has a named string type with an optional brand, and a type-aware ESLint rule fails when such a value reaches JSX text or a toast without the module. `no-restricted-imports` blocks the fake-value functions outside it. The brand is optional, so a plain string still fits the type, and code that sorts, filters or compares the values is unchanged.

Incognito mode covers the screen only. A copied value and an exported file keep the real values, because they never show in a screenshot and the user still needs them.

Considered options:

- **The server masks.** Rejected: search, sort and filter on a masked list would run against the fake values, and every handler would have to read the setting.
- **Each screen masks on its own.** Rejected: this was the state that leaked.
- **A lint rule without types.** Rejected: it cannot tell a torrent name from an instance name, so it raises false alarms.
- **A planted-value test for each screen.** Rejected as the guard: it catches only the screens that have a test. Screen tests still plant values to prove a fix.

Consequences: the frontend lint runs one type-aware rule, which makes `pnpm lint` take 10 to 25 seconds longer, depending on the machine. A new sensitive field gets its type in the API types, or the rule cannot see it.
