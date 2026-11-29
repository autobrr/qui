---
status: accepted
date: 2026-11-29
---

# Every cross-seed Service comes from NewService

Production and every test build the cross-seed Service through `NewService`. It takes one struct of named parts in place of 18 positional parameters and five setters, builds every part of its own (the caches, the Adder, the Aligner, the Partial pool, and the Copy groups job), and checks none of its inputs for nil. A test in the package builds through one test helper that fills each part that the test does not give with a form in memory, and that closes the caches when the test ends. The Service reads qBittorrent through an interface of the methods that it calls. `NewService` takes a sync that also covers the narrow interfaces of the parts that it builds, and a test fake embeds the empty fake of the helper and writes only the methods that its test reaches. A nil check stays only on a part that production can lack, or that needs a database to fill. Issue #4633.

## Considered options

- **A test builder beside the positional constructor.** Rejected: the builder and the constructor would each wire the Service, and the next part would go into one of them.
- **Functional options on the constructor.** Rejected: an option that a caller leaves out needs a default in production code, which is the dual path that ADR 0005 and ADR 0099 remove.
- **Split the qBittorrent interface to the cap of five methods.** Rejected: one sync manager fills each piece, and #4639 moves the Injection's share of the methods out of the Service.
- **Every test on the qBittorrent stub, with no interface.** Rejected: the stub needs an instance store on a database, which a test in `synctest.Test` cannot touch, and many fakes script a failure or count calls.
- **Fake every database store in memory.** Rejected: the stores are concrete types with many methods, and the tests that reach them already run on a test database.

## Consequences

- A test fails when Go code in qui builds a cross-seed Service with a composite literal outside `NewService`.
- A test that reaches a database store that it did not give crashes at first use, as ADR 0099 says of a missing required part.
- ADR 0005 names this ADR for the cross-seed interface.
- A change that adds a second way to build the Service, or a nil default in `NewService`, reverses this decision and needs a new ADR.
