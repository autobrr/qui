---
status: accepted
date: 2026-12-08
---

# Lint fails on code that nothing uses

Most changes to qui come from coding agents, and an agent copies the code that it finds as the pattern for new code. Dead code stays in the tree because the checks read one file at a time: ESLint's `no-unused-vars` does not see an export that no other file imports, and golangci-lint's `unused` does not see an exported Go function. On `develop` at 52e4bdcfa the frontend held 2 files and 25 exports and types that nothing used, and the Go code held 1 exported function that nothing called.

Two checks now fail on such code, and the backlog was deleted in the change that added them, so each check starts at zero:

- **Frontend: `knip`.** `pnpm check:unused` in `web/` runs `knip` with `web/knip.json`. It fails on a file under `web/src` or `web/scripts` that no entry point reaches, on an export or an exported type that no file uses, and on a dependency in `web/package.json` that no file imports. The config sets `ignoreExportsUsedInFile`, so an export that its own file uses passes: it is not dead code, and removing its `export` only churns the diff. It sets `includeEntryExports`, so an unused export in an entry file such as `src/main.tsx` or `src/demo/main.tsx` fails too. The config also names the entry of the demo build (`src/demo/main.tsx`), ignores the ESLint rule fixtures and the generated `src/types/*.generated.ts` files, ignores unused exports, but not unused files, under `src/components/ui/`, where shadcn primitives export sub-parts that qui does not use yet, and ignores `@tanstack/router-cli`, which runs from the command line.
- **Go: `deadcode`.** `go run ./scripts/deadcode` runs `golang.org/x/tools/cmd/deadcode -test -json ./...` once with `GOOS=linux` and once with `GOOS=windows`. It fails on a function or method outside a `_test.go` file that neither run reaches from a `main` package or a test. Tests count as roots, so a helper that only tests call passes. A function declared in a `_test.go` file never fails, so a test stub may keep a method that only satisfies an interface. A function counts only when both runs report it, so code behind a build tag of one platform passes, because the other run does not load it. The tool is pinned with a `tool` line in `go.mod`, at the version of `golang.org/x/tools` that qui already requires.

## Where the checks run

| Check | Local | CI |
|---|---|---|
| `knip` (about 4 s) | `make lint-web`, and so `make lint`, `make precommit`, `make prepush` (web part), `make lint-full` | `Lint / web` when the pull request changes `web/` |
| `deadcode` (about 30 s) | `make lint-deadcode`, `make prepush` (Go part), `make lint-full` | `Lint / backend` when the pull request changes Go code |

`deadcode` loads the whole program twice, so it stays out of `make lint-go` and `make precommit`, which agents run while they iterate. `make lint-go` keeps the whole-repo `unused` run for unexported Go code.

## Consequences

- An agent that leaves a helper, an export, or a file behind gets a lint failure that names it, and deletes it in the same change.
- `deadcode` reports functions and methods only. An exported Go type, constant, or variable that nothing uses still passes.
- A production function that only tests call passes the Go check. Without `-test`, `deadcode` reports 26 of them and about 200 helpers of test-only packages, too many to start at zero.
- A function that only the code of one platform calls passes, also when it sits in a file for all platforms: a caller on Linux or on Windows is enough.
- A shadcn primitive under `src/components/ui/` may keep exports that nothing uses, but a whole file that nothing imports fails.
- A script that `web/package.json` runs, such as `scripts/check-locale-backticks.mjs`, may keep an export that nothing uses: `knip` does not check the exports of a script entry. Listing `scripts/*.mjs` under `entry` would check them, but would also make every script an entry, so a script that nothing runs would no longer fail.
- `knip` prints a configuration hint that the `src/types/*.generated.ts` ignore finds nothing today. The ignore stays, so that a closed set that the generator writes for Go alone does not fail the frontend check.

## Considered options

- **A ratchet with an allowlist of today's dead code.** Rejected. The backlog was about 180 lines in the frontend and 12 in Go, small enough to delete in the same change, and an allowlist would keep the dead code that agents copy.
- **`ts-prune` or `ts-unused-exports` for the frontend.** Rejected. Neither finds unused files or dependencies, and `ts-prune` is archived.
- **`unparam` in `.golangci.yml`.** Rejected for this rule. It reports unused parameters and constant returns, not unreachable functions, and reports 58 findings on `develop`.
- **`deadcode` without `-test`.** Rejected. It reports each helper that only tests use, and a test helper is not dead code.
- **`deadcode` on Linux only.** Rejected. It would report each function that only Windows code calls.
