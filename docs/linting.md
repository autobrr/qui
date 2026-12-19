# Linting Notes

## Commands

- `make precommit`: `check-mojibake` and `generate`, then fmt + gofix on the files changed since the `origin/develop` merge-base, committed, uncommitted, or untracked, then `make lint`, `make lint-ratchet`, `make typecheck-frontend`, `make check-i18n`, `make check-feature-map`, and `make test-frontend-changed`.
- `make prepush`: the checks before a push, picked from the files that the branch changes since the `origin/develop` merge-base, an uncommitted or untracked file included. `scripts/prepush.sh` lists them.
  - Each branch: `check-mojibake`, and the check of each changed docs, `.github/`, or script file: `actionlint` or a syntax check, the ADR number test, the `.github/scripts` tests, and the tests that read a changed file under `documentation/` or `docs/`: the whole Go package of each `_test.go` file, and each frontend test file, whose source holds the full path of that file from the repo root, as the theme test holds `documentation/docs/features/custom-themes.md`. A test that builds the path from parts, or names only the file name, is not found. A branch that changes only Markdown, `documentation/`, `docs/`, `.github/`, or shell and Python scripts stops here.
  - A changed file under `web/` adds the web part: `make fmt`, `make lint-web`, `make lint-ratchet`, `make typecheck-frontend`, `make check-i18n`, `make check-feature-map`, and `make test-frontend-changed`.
  - Any other changed file adds the Go part: `make generate`, `make fmt`, `make gofix-changed`, `make lint-go`, `make lint-deadcode`, `make lint-ratchet`, the tests of the changed Go packages, and `make test-frontend-changed`. On Linux, the Go tests run in the loopback-only sandbox of `scripts/noegress`, as in CI. When the sandbox cannot start, for example where unprivileged user namespaces are off, they run without it and print a warning.
  - Mutation testing and the match corpus run only in CI.
- `make lint`: `make lint-go` and `make lint-web`. golangci-lint on Go issues that are new since the `origin/develop` merge-base, then the `unused` linter on the whole repo, then the full `pnpm lint` and `pnpm check:unused`. A change can make unchanged code unused, so the `unused` run does not stop at changed lines. A frontend lint error in any file fails it, not only an error in a changed file. `pnpm lint` also fails on a warning, so each frontend rule is `error` or off. CI runs the same full `pnpm lint` when a pull request changes a file under `web/`.
- `make lint-deadcode`: `go run ./scripts/deadcode`, the Go half of the unused-code rule (ADR 0119). It reports each function or method outside a `_test.go` file that no `main` package and no test reaches, on Linux and on Windows. It loads the whole program twice and takes about 30 seconds, so `make prepush` (Go part), `make lint-full`, and CI run it, and `make lint` does not.
- `pnpm check:unused` in `web/`: `knip` with `web/knip.json`, the frontend half of the unused-code rule. It reports a file that nothing imports, an export or an exported type that no file uses, and a dependency that no file imports. An export that its own file uses passes. Under `src/components/ui/`, only an unused file fails. Delete what it reports. If an entry point is missing, such as a new build entry, add it to `entry` in `web/knip.json`.
- `make lint-ratchet`: run the linters in `scripts/ratchet/golangci.yml` and compare the problems in each file with `scripts/ratchet/allowlist.json`. The target first lowers each entry above the count of its file: commit that change to `allowlist.json`. CI runs the same check, without the lowering, on each pull request that changes Go code, `go.mod`, `go.sum`, `lint.yml`, a migration, an ADR, `.golangci.yml`, `scripts/ratchet/`, `web/eslint-suppressions.json`, or `.file-size.json`. The target compares with the allowlist at the merge base of `origin/develop` and your branch, so a count that `develop` lowered after your branch started is not growth. In a shallow clone without that merge base, the target compares with `origin/develop`. If a merge is not committed yet, or your `origin/develop` is behind, the target reports growth that is not real. Commit the merge first, or run `git fetch origin develop`.
- `make typecheck-frontend`: `tsc -b` in `web/`, the type check that the frontend build runs first. ESLint and Vitest do not report type errors.
- `make test-frontend-changed`: the Vitest tests for the files that the branch changes since the `origin/develop` merge-base, an uncommitted or untracked file included. It looks only at the files that the frontend reads: each file under `web/`, and each file outside `web/` that a file under `web/src` names by a relative path, for example the theme files in `internal/themes/assets/`. The target finds only a path that is one string and starts with `../`.
  - No such file changed: no tests run.
  - Each changed file is under `web/src`: `vitest related --run` runs the test files that import a changed file, directly or through other modules. A change to `web/src/test/setup.ts` runs every test, because each test loads it. A test that reads a file with `node:fs`, such as `web/src/index.css`, does not count as importing it, so locally that test can miss the change. CI still runs it.
  - A changed file is outside `web/src`, for example `web/package.json`, `web/pnpm-lock.yaml`, `web/vitest.config.ts`, `web/index.html`, or a theme file: the whole suite runs. Vitest cannot map those files to tests, and some of them, such as `documentation/docs/features/custom-themes.md`, are in paths that CI does not test.
  - Without `origin/develop`, the whole suite runs.

  CI runs the whole suite on each pull request that changes a file under `web/`, `internal/themes/assets/`, or `scripts/notices/`, or changes `go.mod`, `go.sum`, or `release.yml`.

Frontend lint covers `web/src`, the config files at the web root except `web/vite.config.ts`, and `web/scripts/**/*.mjs`. The scripts run under Node, so they get the recommended rules and Node globals, not the React or stylistic rules.

## Version Pin

CI pins the golangci-lint version in `.github/workflows/lint.yml`. A local golangci-lint must read the export data that your Go toolchain writes. A golangci-lint that is older than your Go toolchain can fail to read that export data. With such a pair, lint reports false `typecheck` errors in packages that compile, and these errors can hide real issues.

A local golangci-lint that is newer than the pin can find problems that the pinned version does not find. Then `make lint-ratchet` can fail on a file that your branch does not change, while the ratchet job in CI passes. `make lint` and `make lint-ratchet` print a warning when your golangci-lint is not the CI pin. To get the counts that CI gets, install the pinned version with `go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@<pin>`, where `<pin>` is the version in `lint.yml`.

Bump the CI pin in its own PR. Run `make lint-full` first, because `make lint` reports only new issues, and a new golangci-lint version can find issues in old code.

## A Copy of the Config

The `path` and `path-except` rules in the `exclusions` of `.golangci.yml` match paths relative to the folder of the config file. In a copy outside the repo root, for example the config of the merge base in a scratch folder, those rules no longer match, and the copy reports false forbidigo hits. Add `relative-path-mode: wd` under `run:` in the copy, and run golangci-lint from the repo root.

## Rules and Their Checks

Each repeated mistake gets a rule and, where it can, a check that fails on it. When a maintainer corrects an agent, fix the mistake and add its row. When the row already says "judgment", the mistake is a repeat: add a check in the same change. Delete a row once its mistake cannot happen.

| Rule | Check |
|---|---|
| No code comments | `make lint-ratchet`, ESLint `qui/no-comments` |
| No real `time.Sleep` in a Go test | `make lint-ratchet` (`testsleep`) |
| A torrent hash in a test fixture is 40 or 64 hex characters | `make lint-ratchet` (`testhash`), ESLint `qui/fixture-hash`. A hash that a helper builds or a map with another name holds: the reviewer rule |
| A struct, not `map[string]any` | `make lint-ratchet` (`mapany`) |
| Read the link count and file identity of a local path through the local fsops backend (`internal/fsops/local/identity_*.go`) | forbidigo (`Stat_t`/`Statx_t` `Nlink`, `Ino`), `TestIdentity_HardlinkedFileReadsTwoLinksOnEveryRead`, `TestGetHardlinkIndex_FailedIdentityReadLeavesNoScope` |
| A torrent hash is an `infohash.Hash`, parsed where it enters qui. Look a torrent up through `qbittorrent.HashIndex`, and fold no hash case inline | forbidigo (`SyncSnapshot.Torrent`), `make lint-ratchet` (`hashcase`), the `infohash` tests |
| Dedupe torrent hashes with `infohash.Unique` or `infohash.UniqueStrings`, and keep a set of them in an `infohash.Set` | forbidigo (`uniqueHashes`, `distinctHashes`), `make lint-ratchet` (`hashset`) |
| Every request to a RED/OPS site takes the site's Request slot | forbidigo (`gazellemusic.NewClient`, `gazellemusic.NewRequestSlots`, a stored RED/OPS API key), `TestEveryClientOfOneServiceTakesItsSiteRequestSlot`, the fake-site cooldown tests (`gazelle_cooldown_test.go`, `gazellemusic/ratelimit_test.go`) |
| Cross-seed selects active instances through `Service.resolveInstances`. Local match checks need the full list to report unchecked instances. | forbidigo (`instanceProvider.List`), `TestCrossSeedSkipsDisabledSources`, `TestRSSSkipsDisabledSources` |
| The partial pool sends commands through `partial_pool_control.go`. A changed save path or file selection releases a completed seed. | forbidigo (`partialPoolSync.BulkAction`), `TestPartialPoolReleasesOnlyTheChangedSeed`, `TestPartialPoolRestartsWithReview`, `TestPartialPoolPauseLogBudget` |
| No DEBUG or INFO line about an off feature | `make lint-ratchet` (`offlog`) |
| A step that tests replace is a part that the constructor always fills, with no production branch on a function field that only tests set | `make lint-ratchet` (`testhook`) |
| A search asks the whole Site pick of its Trigger, and a site picker reads its sites from `web/src/lib/site-pick.ts` (ADR 0098) | `make lint-ratchet` (`sitepick`), forbidigo, ESLint `no-restricted-properties` |
| A line that fires on each request, tick, or torrent goes at TRACE | `TestWebhookCheckWritesDebugOnlyForAMatchOrNearMiss` and `TestSeasonPackCheckWritesNoDebugLineWithoutMatch` for the checks that autobrr calls on each announce, `logbudget.AssertFlat` for loops over torrents. Other paths: judgment |
| A code file stays under 20,000 bytes. A file already over it on `develop` may grow ("File Size" below) | `make lint-ratchet` (`.file-size.json`) |
| A lint exception gives its reason on the line, and a maintainer approves a new one | `nolintlint`, ESLint `qui/disable-reason`, the Exceptions workflow |
| Only tests and test helpers can import packages that skip the subprocess check (G204) | depguard (`test-helpers-stay-in-tests`), `TestTestOnlyHelpersMatchBetweenG204AndDepguard` |
| A list that shows one value of one field uses the List filter from the kit | the `no-restricted-syntax` List filter guard; Tabs or a dropdown: the reviewer rule |
| Effects only in listed hooks, the folder order, feature entry files, no `title=` tooltips, each page in `Page` | `pnpm lint` |
| Frontend source gets a narrower type from a type guard, a zod schema, or a type on the source of the value, with no new `as` cast and no new `!` (ADR 0089) | `pnpm lint` |
| A page passes a UI primitive a static class value that lint can read (ADR 0090) | `pnpm lint` |
| Only the run history (`internal/services/runhistory`) reads and writes Run results | depguard (`run-results-go-through-the-run-history`) |
| Only the run history folder (`web/src/components/run-history`) calls the Run results requests and imports the run row and the run dialog | ESLint `no-restricted-properties` (`api.listCrossSeedRunResults`), `no-restricted-imports` (`RunRow`, `RunDialog`, `runResultsQuery`) |
| UI text goes through i18n keys, with no dead keys | `pnpm check:i18n` |
| Each new endpoint is in the OpenAPI spec | `TestAllEndpointsDocumented`, `make test-openapi` |
| A handler reads its JSON body and writes its JSON answer through its `shape.IO` entry, and the API description shows the shapes that the Go types state (ADR 0130) | `make lint-ratchet` (forbidigo on `RespondJSON` and the JSON body readers in `internal/api/handlers`), `TestEveryOperationStatesItsShape`, `TestOperationShapesAreCurrent`, `TestPathEntriesPointAtTheirShapes` |
| No response gives a stored credential, and only a backup download, which needs `Backups: write`, gives a tracker passkey to an API key without `Torrents: write` (ADR 0040) | `TestReadKeyGetsNoPlantedSecret` reads each route that a key with only read Permissions reaches (ADR 0087). A secret that its rig does not plant: judgment |
| A handler returns a secret in a type with a Secret shape and writes it with `RespondJSON` (ADR 0107) | the compiler, forbidigo, `TestEveryShapeHidesEveryString`, `TestReadKeyGetsNoPlantedSecret`. A plain string that holds a secret: judgment |
| A workflow job that runs code from a fork or a pull request head has no write permission and no stored secret | `TestNoJobRunsForkCodeWithWriteAccessOrASecret` |
| A route reads at most 1 MiB of a request body before sign-in | `TestRoutesReadAtMostOneMiBOfABodyWithoutSignIn` |
| The feature map lists each route and dialog with steps | `make check-feature-map` |
| The rows of the match corpus only grow. The code that runs them goes in `match_corpus_helpers_test.go` | the Match corpus workflow |
| A maintainer approves a moved starting commit, a looser benchmark limit, a changed workload, or a removed benchmark (ADR 0093) | the Benchmark approval workflow |
| Every modal opens through `ResponsiveDialog` or `ConfirmDialog` from the kit (ADR 0117). Only files in `modalPermanentExceptions` of `web/scripts/modal-guard.mjs` keep a raw primitive, each for its reason | ESLint `no-restricted-imports` (`ui/dialog`, `ui/alert-dialog`, `ui/drawer`, `vaul`, `CommandDialog`), `no-restricted-syntax` (a bottom `SheetContent`), the `modal guard` tests of `web/scripts/eslint-config.test.mjs` |
| A value that Incognito mode hides reaches the screen only through the incognito module (ADR 0103) | ESLint `qui/incognito-screen` (type-aware), `no-restricted-imports` |
| The top bar shows the logo and the Show sidebar button only through `HeaderBrand`, and a new sidebar state does not compile until `HeaderBrand` handles it | ESLint `no-restricted-imports` (the logo files and `usePersistedSidebarState`, in `Header.tsx` and `HeaderInstanceTitle.tsx`), the compiler |
| Code asks `themeLook` (`web/src/utils/themeLook.ts`) which look and which colors a theme shows, and a theme that is always light or always dark says so in its file with `@lightOnly: true` or `@darkOnly: true` | ESLint `qui/theme-look`, the one-look tests of `web/scripts/theme-check.test.mjs` |
| Icons inside `Button` size with `size-*` rather than `h-*`/`w-*`, which `Button` overrides to `size-4` | ESLint `qui/button-icon-size` |
| Key listeners live only in the shortcut listener module (`web/src/lib/shortcuts/listener.ts`) | ESLint `qui/no-key-listener` |
| Buttons and menu items in `TorrentContextMenu`, `QueueSubmenu` and `TorrentManagementBar` have no action handlers or prop spreads | ESLint `qui/no-action-handler` |
| Tests use `stubPhone` or spread `await importOriginal()` instead of partially mocking `@/hooks/useMediaQuery` | ESLint `qui/no-partial-media-query-mock`, `web/src/test/stubPhone.test.ts` |
| File-specific ESLint overrides inherit the shared import, property, and syntax bans. `withModalGuard` in `web/scripts/modal-guard.mjs` puts the modal exemption after each block, so a later block cannot undo it | `web/scripts/eslint-config.test.mjs` |
| Each ADR in `docs/adr/` has a number of its own | `TestNoTwoADRsShareANumber` |
| No code that nothing uses: a frontend file, export, exported type, or dependency, or a Go function that no `main` package or test reaches on Linux and Windows (ADR 0119) | `pnpm check:unused` (`knip`), `make lint-deadcode` |
| A test checks a result: not only that a mock got a call, not static markup, and not a repeated type or constant | judgment: `docs/standards/tests.md` and the reviewers. Lint cannot tell a mock at the boundary, where the call is the result, from a spy that proves nothing |
| No private tracker links or release names in public text, new UI copies an existing page | judgment: the root `AGENTS.md` and `web/AGENTS.md` |

## Test Helpers

Moving a subprocess call from a Go test to a shared test helper should not require a G204 suppression. The G204 and depguard rules in `.golangci.yml` list the packages under `internal/testutil` that only tests use. New packages start with G204 enabled.

All other checks still apply to helpers. To rerun the test binary, use `os.Executable()`. Reading the program name from `os.Args[0]` also triggers G702.

## Prove a New Rule

To prove that a new forbidigo or depguard rule fires, add a temporary violation and lint the package.

- Put the violation on its own line. golangci-lint keeps one issue per line, so a hit from another linter on the same line hides the hit that you want.
- If a forbid pattern must cover each entry point of a package, read the full output of `go doc -short <pkg>`. Do not filter it with a word. A filter misses entry points with other names.
- Use an inline `//nolint:<linter> // reason` where the line can carry one. A `source:` exclusion in `.golangci.yml` also exempts each exact copy of the line in the same file. Keep `source:` exclusions for lines that cannot carry a nolint.

## Ratchet

The linters in `scripts/ratchet/golangci.yml` are rules that existing code does not pass yet. `scripts/ratchet/allowlist.json` records the number of problems in each file that broke a rule when the rule was added. `go run ./scripts/ratchet` applies them, together with the counters of its own (`offlog`, `mapany`, `hashset`, `hashcase`, `testsleep`, `testhash`, `sitepick`, `testhook`), the held ESLint suppressions, the file size limit, and the comment ban. Each failure message says what to change. The total of a linter never grows past its total on the base branch.

- The linters in the ratchet, except `gocognit`, accept `//nolint:<linter> // reason` when the code is correct on purpose.
- To get the count for a new or split file, run `go run ./scripts/ratchet` before you edit `allowlist.json`. Each "reports N problems, the allowlist allows M" line names the file, the linter, and N.
- If you move code that has ratchet problems into another file, or rename such a file, move its count to the entry of the new path in the same change. The total check fails only when the total of a linter grows, and its message names each entry that grew. ADR 0077 has the reason.

Each day, `.github/workflows/ratchet.yml` fixes up to 5 problems in one file of `allowlist.json` and opens a pull request with the `ratchet` label. ADR 0020 describes it. It does not take the `offlog`, `mapany`, `testsleep`, `testhash`, `hashset`, or `testhook` entries, and it opens no pull request while one with its label is open. The held effects of the frontend go down outside CI. See "Held Effects" below.

### Lines About an Off Feature

`docs/standards/logging.md` bans a DEBUG or INFO line about a feature that is off or not set up (ADR 0074). The `offlog` key of `allowlist.json` holds the lines from before the ban. It is not a golangci-lint linter: the ratchet command counts the lines in each tracked Go file itself, with `scripts/offlog`. It skips `_test.go` files.

A line counts when its level is DEBUG or INFO, and one of these is true:

- A message literal says `disabled`, `not enabled`, `not configured`, `turned off`, or `is off`.
- The line is in the body of an `if` that tests an off switch: `!x.Enabled`, `x.Disabled`, `disabled()`, a name that ends in `Off`, or the `else` of `if x.Enabled`. A name that ends in `Active` or `Configured` counts like `Enabled`. With `&&` and `||`, the line counts only when the condition proves that the switch is off: `!x.Enabled && y` does, and `x.Disabled || y` does not.

When a file has more lines than its entry allows, the command prints the position of each counted line in that file. A warning or an error never counts, so this rule has no `nolint` marker.

The counter reads only the syntax tree. It cannot read the text of a message that a variable holds, and it does not take a `switch` case for a test of an off switch, so a line there counts only by the other rule. It does not see a line that a helper function writes, or a notification.

### Sleeps in Tests

The `testsleep` key of `allowlist.json` holds the sleeps from before the rule. Like `offlog`, it is not a golangci-lint linter: `scripts/ratchet/testsleep.go` counts each `time.Sleep` in each tracked `_test.go` file. A sleep does not count in the function that a test passes to `synctest.Test`, or in a function that calls `synctest.Wait`, because `synctest.Wait` works only in a bubble. A sleep in code that runs while Go evaluates the arguments of `synctest.Test`, for example in a function that builds the test function, still counts. It has no `nolint` marker.

The counter reads one file at a time. It counts a sleep in a function that runs in a bubble but does not call `synctest.Wait`, for example a body that a helper passes to `synctest.Test`. Call `synctest.Wait` after the sleep. It returns once every other goroutine of the bubble has ended or is blocked, for example on a channel or on a timer that has not fired yet. A goroutine can block before its work is done, so a test that checks the result of that work also waits for the result on a channel. The counter does not see a sleep in a file that is not a `_test.go` file.

### Fixture Hashes

`docs/standards/tests.md` asks for 40 or 64 hex characters in each fixture hash. The `testhash` key of `allowlist.json` holds the hashes from before the check. Like `testsleep`, it is not a golangci-lint linter: `scripts/ratchet/testhash.go` reads each tracked `_test.go` file and counts each string literal that `infohash.Parse` rejects in one of these places. It has no `nolint` marker.

- The value of a key, a variable, or a field whose name ends in `hash` or `hashes`, in any letter case, also before `V1` or `V2`: `Hash: "h1"`, `req.TargetHashes = []string{"e01", "full"}`, `"infohash_v2": "zz"`. In a list, each string counts.
- A key of a map literal under a name that ends in `ByHash` or starts with `HashTo`: `HashToDomains: map[string]...{"h1": ...}`.

An empty string and a string with a space in it do not count. A name for another kind of hash, such as `KeyHash` or `titleHash`, does not count: `otherHashWords` in `testhash.go` lists the words. A test of a string that is no hash gives the string a name that says so, such as `notHex`, and passes the name.

The counter reads only the syntax tree. It does not see a hash that code builds, as `"hash" + strconv.Itoa(i)`, an argument of a helper, or a map under any other name. A reviewer still reads those.

In the frontend tests and `web/src/test`, the ESLint rule `qui/fixture-hash` reports the same strings as the value of a property or a `const` with such a name, and a template literal with a part that is not hex, such as `` `hash-${index}` ``. The `hash` of an address does not count: a string that starts with `#`, or a `hash` beside a `pathname` or an `href`. "Suppressed ESLint Rules" below describes its held counts.

### Test-Only Hooks

The `testhook` key of `allowlist.json` holds the hooks from before the rule. Like `mapany`, it is not a golangci-lint linter: `scripts/ratchet/testhook.go` reads the non-test files of each package directory and counts each `== nil` or `!= nil` on a struct field of function type that no non-test code sets. It also counts the check on a local that holds a copy of such a field, as in `run := s.hook; if run == nil` or `if run := s.hook; run != nil`. It has no `nolint` marker.

- A field counts as set when non-test code of its package assigns it (`x.hook = fn`) or names it as a key of a composite literal, for example in the constructor or a setter. An exported field also counts as set when non-test code of another package sets it.
- The counter reads the syntax tree and matches fields by name, so a field of the same name on another struct of the package that non-test code sets hides a hook. A function type counts when it is a `func` type literal or a type of the package declared as one.
- It skips `_test.go` files and `internal/testutil/`, where every caller is a test.

### Suppressed ESLint Rules

`web/eslint-suppressions.json` records the number of reports that each file had when a rule was added. ESLint fails a file that has more reports of the rule, or fewer. These rules have entries:

- `@typescript-eslint/consistent-type-assertions` reports each type cast (`value as Type`) outside the tests and `src/test`. `as const` and `satisfies` pass. ADR 0089 has the reason.
- `@typescript-eslint/no-non-null-assertion` reports each `value!` outside the tests and `src/test`. Check the value, or give its source a type without `null` and `undefined`. ADR 0089 has the reason.
- `qui/button-icon-size` reports an SVG or icon inside `Button` that uses `h-*`/`w-*` without `size-*`, which `Button`'s `[&_svg:not([class*='size-'])]:size-4` silently overrides.
- `qui/disable-reason` reports an `eslint-disable` comment that gives no reason. See "Exceptions" below.
- `qui/entry-files` reports an import into a subfolder of a feature folder, such as `components/instances/marks`, from a file outside that feature. The files at the root of a feature folder are its entry files, and the tests are outside the rule. ADR 0081 has the reason.
- `qui/fixture-hash` reports a torrent hash in a frontend test or in `web/src/test` that is not 40 or 64 hex characters. See "Fixture Hashes" above.
- `qui/incognito-screen` reports a value that Incognito mode hides when it reaches the screen without the incognito module. See "Incognito Mode" below.
- `qui/layer-order` reports an import from a folder of `web/src` that comes later in the folder order than the folder of the file. `layers` in `web/eslint.config.js` holds the order, and the tests are outside the rule. ADR 0076 has the reason.
- `qui/no-direct-effect` reports each call of `useEffect`, `useLayoutEffect`, or `useInsertionEffect` outside the tests and outside the hooks in `effectHooks` of `web/eslint.config.js`. ADR 0073 has the reason.
- `qui/no-key-listener` reports `addEventListener` with `keydown`, `keyup`, or `keypress`, assignments to `onkeydown`, `onkeyup`, or `onkeypress`, and imports of shortcut libraries (`react-hotkeys-hook`, `hotkeys-js`, `mousetrap`, `tinykeys`) outside the tests and `src/lib/shortcuts/listener.ts`.
- `qui/no-partial-media-query-mock` reports `vi.mock("@/hooks/useMediaQuery", ...)` in tests when the factory omits `importOriginal`, which wipes out the other media-query hooks and constants.
- `react-hooks/exhaustive-deps` reports a hook whose dependency list does not match the values that the hook reads.
- `react-refresh/only-export-components` reports a file that exports a component and another value, because fast refresh then reloads the whole file.
- `shadcn/no-arbitrary-values` reports an arbitrary value in a class outside layout, such as `text-[11px]`, outside the tests, `src/test`, `src/components/ui`, and `src/components/kit`. Use a class from the scale or a theme token. ADR 0090 has the reason.
- `shadcn/no-raw-colors` reports a color from the Tailwind palette, such as `text-yellow-500`, a color class that the theme does not define, and a raw color in an SVG attribute such as `fill`, outside the tests and `src/test`. ADR 0090 has the reason.
- `shadcn/no-restyle` reports a class on a Button, a Badge, or a Label that is not layout, such as `text-xs`, `px-2`, or `text-muted-foreground`, outside the tests, `src/test`, `src/components/ui`, and `src/components/kit`. ADR 0090 has the reason.
- `shadcn/require-static-classes` reports a dynamically built `className` on a UI primitive that `@shadcn/lint` cannot read, outside the tests, `src/test`, `src/components/ui`, and `src/components/kit`. ADR 0090 has the reason.

After you fix a report of one of these rules, run `pnpm exec eslint --prune-suppressions <file>` in `web/`. Do not add to the file with `--suppress-rule`. The ratchet compares the total of each rule with the total on the base branch, so code that moves to another file with its count does not fail the check. A rule that is not in that list may have no entries, so its reports cannot come back.

A new rule that old code breaks starts the same way: add its name to `suppressedRules`, and write its reports to the file one time with `pnpm exec eslint --suppress-rule <rule>` and the paths of the `lint` script in `web/package.json`.

### Incognito Mode

`qui/incognito-screen` (`web/scripts/incognito-screen-rule.mjs`) is the one rule of the frontend lint that reads types (ADR 0103). A rule that reads only the syntax cannot tell a torrent name from an instance name, so it would report every `{x.name}`. With types, it reports only a value whose type comes from `web/src/types/sensitive.ts`, such as `TorrentName` or `TrackerAddress`. Only its config block in `web/eslint.config.js` sets `parserOptions.projectService`, and it covers the source files that ship, not the tests. Type information makes `pnpm lint` take 10 to 25 seconds longer, depending on the machine.

- **What it reports:** a value of a sensitive type in a JSX child, in a JSX attribute that shows text (`title`, `label`, `description`, `placeholder`, `tooltipContent`, and the others in `textAttributes` of the rule), or in an argument of a `toast` call. It follows the value into a template literal, a `+` concatenation, the interpolation values of a `t()` call, both branches of `? :`, both sides of `||` and `??`, the right side of `&&`, the text of a string method such as `slice`, and the new text of `replace` or `padStart`. The message names the function of `useIncognito` from `web/src/lib/incognito` to show it through.
- **What it passes:** a value that a function of `useIncognito` returns, a value that goes to the clipboard, a file, a `key`, or a `value`, and a value that code sorts, filters, or compares.
- **What it does not see:** a value that a variable or a prop typed as `string` holds, a value built from a sensitive one by other code, such as a `join`, and the keys of a `Record`. A new sensitive field of an API response gets its type from `web/src/types/sensitive.ts` in the type of the response, or the rule cannot see it.

### UI Primitive Styling (`@shadcn/lint`)

`@shadcn/lint` guards the styling of UI primitives (ADR 0090). Each rule turns on in its own change with its settings. A rule that holds existing findings also gets its held counts in `web/eslint-suppressions.json` and its name in `suppressedRules` of `scripts/ratchet/comments.go`.

- **What the rules do not see:** a plain `<button>` or `<span>`, the files in `web/src/components/ui/` (primitives), and `web/src/components/kit/` (the kit). `shadcn/no-unknown-classes` and `shadcn/no-raw-colors` cover all three, except that `shadcn/no-raw-colors` is off for the two logo files (see **Raw colors**). `shadcn/no-arbitrary-values` also covers plain elements, but not the files of the primitives and the kit. Test files and `src/test/` stay outside all `@shadcn/lint` rules.
- **Named font sizes:** beside the sizes of Tailwind, `web/src/index.css` has `text-10` (10 px) and `text-13` (13 px). Use `text-10` for a caption (a small badge takes it from `size="sm"`), and `text-13` for values in fixed-width type, the sidebar on a short screen, and reading text on a phone. Each sets a font size and no line height, and takes the line height of its parent. `tailwind-merge` reads such a name as a text color until the list in `web/src/lib/utils.ts` has it, and then drops the real color. A new named size needs the maintainer's word, the theme stylesheet, and the list in the merge helper together. `web/src/lib/__tests__/utils.test.ts` fails on a name that only the stylesheet has.
- **Restyled primitives:** `shadcn/no-restyle` checks the primitives that the pattern of its contract in `web/eslint.config.js` names (Button, Badge, and Label), and each wrapper that forwards its classes to one of them. Layout classes (margin, width, height, position, and the like) pass. A color, a font size or weight, a padding, a gap, a radius, or a transition fails. A status badge takes its `variant`. A further primitive joins the pattern in the change that adds its options. The rule does not see a class that code picks with a computed key or gets from a function.
- **Options of Button, Badge, and Label:**
  - `<Badge size="sm">`: 10 px text with the padding of a plain badge, for a badge in a row of small text.
  - `<Badge variant="success">`, `variant="warning"`, and `variant="info"`: a status badge, tinted with the status color of the theme (a 10 % fill, a 20 % border, and text in the color). It takes `size="sm"` too.
  - `<Label size="sm">`: 12 px text without the tight line height of a plain label, for a field in a dense form, such as the actions of a workflow.
  - `<Button size="xs">`: 12 px text, 28 px high, for a small button.
  - `<Button variant="inverted">`: a button on a surface in the primary color, with the two colors of a plain button swapped, as in the notice of a newer qui.
  - `<AlertDialogAction variant="destructive">`: the button of a confirmation that runs a destructive step, such as a delete, the cancel of a run, or a replaced SSH host key. Its classes are the ones that the confirmations had before the option, not the ones of `<Button variant="destructive">`, which has white text, another focus ring, and a 60 % fill in dark mode. `shadcn/no-restyle` does not check `AlertDialogAction` yet.
- **Options of Alert:** `<Alert variant="success">`, `variant="warning"`, and `variant="info"` draw a 50 % border, a 10 % tint, the icon, and the text in the status color. `shadcn/no-restyle` does not check `Alert` yet: its pattern would hold 9 restyles of today in `CrossSeedPage.tsx` and `RSSPage.tsx`, and the held total of a rule only shrinks.
- **Looks with no option:** a badge with 10 px text and `px-1.5` or `uppercase`, a label with `text-sm` or `gap-1`, a button that builds the `xs` size by hand, a status badge with a 40 % or 50 % border, a status badge with a solid fill or with no fill, and a status button, solid or outline. The maintainer struck these looks, so the existing places stay held, and a new place uses the nearest option.
- **Moving classes into an option:** run `node scripts/class-lists.mjs Badge=badge Label=label` in `web/`, with each primitive as `<Name>=<its file in src/components/ui>`, and put the output in the pull request. The script compares the merged class list of each element of those primitives with the one at `--base <commit>` (without it, the merge base of `origin/develop`), for each branch of a condition, and fails on a difference. `--changed` lists the changed elements. Its limits:
  - It pairs the elements of a file by their order, so it stops when a file gains or loses one, and it skips a file that only one side has.
  - It calls the primitive as a function, so it cannot read one that uses a hook, such as `DialogContent`.
  - A value or a condition that it cannot read counts as equal when its source text and the definitions that it uses in that file are equal. Check a definition in another file by hand.
  - It tries an option that it cannot read without a value and with each value that the base has. It does not try `null`, or a value that only the new side has. A spread can already carry such a value, because TypeScript does not check the extra keys of a spread. Check a spread by hand when the change adds an option or a value.
- **Arbitrary values:** `shadcn/no-arbitrary-values` lets layout classes through (`allow: ["layout"]`): margin, width, height, position, and the like. An arbitrary padding, gap, font size, radius, ring, or transition fails. It does not see a class that code picks with a computed key or gets from a function, such as the size tables in `TrackerIcon.tsx`. Text in 11 px or 9 px has no name on purpose: the existing places stay held, and a new one uses `text-10` or `text-xs`, and a badge uses its `size`.
- **Raw colors:** `shadcn/no-raw-colors` reports a class with a color from the Tailwind palette (`text-yellow-500`, `bg-red-500/10`), a color class that the theme does not define, and a raw color in an SVG attribute (`fill`, `stroke`, `stopColor`, and the like). In a class, `white`, `black`, `transparent`, and `current` pass. In an SVG attribute, `currentColor`, `none`, `transparent`, and a theme variable such as `var(--primary)` pass, and `white` and `black` fail. The rule holds the existing findings by count, such as the group colors of the query builder and the levels of the log viewer. An override in `web/eslint.config.js` turns the rule off for `Logo.tsx`: its 4 fills and strokes take the primary color of the theme with `oklch(from var(--primary) ...)`, which the rule reads as a raw color, and the plugin has no allow list for attributes. The override covers the whole file, so a review checks each color added there. A new override needs a color that comes from the theme.
- **Classes that generate no CSS:** `shadcn/no-unknown-classes` reports a class that Tailwind cannot generate. It holds no findings: correct the spelling, or delete the class. Its allow list in `web/eslint.config.js` has two entries for classes from a stylesheet that the plugin cannot see: `ss-*` (`web/src/spreadsheet-chrome.css`) and `fi` (the `flag-icons` CSS). The third, `toaster`, names the toaster in `sonner.tsx` and has no CSS of its own. A new entry needs a stylesheet that defines the class. The rule does not see a color that the theme does not define, such as `text-danger`, which `shadcn/no-raw-colors` reports. It also does not see a class that code picks with a computed key or gets from a function.
- **Known limit of held counts:** `web/eslint-suppressions.json` holds one count per rule per file, so in a file that already holds findings, a new finding can replace a fixed one without raising the count. Reviewers read the touched lines of files with held findings.
- **Degraded-load guard:** `@shadcn/lint` writes a `[@shadcn/lint]` warning to stderr when configuration cannot be read or (for rules that load the stylesheet) when Tailwind or the theme stylesheet fails to load and the plugin falls back to its bundled grammar. The `Lint frontend` step in `.github/workflows/lint.yml` fails if stderr contains `[@shadcn/lint]`.
- **Updating `@shadcn/lint`:** the plugin is pinned at an exact version in `web/package.json` and excluded from Dependabot's monthly `npm` group in `.github/dependabot.yml`, so its updates arrive in a standalone PR instead of blocking the monthly group, because counts can shift between versions and it calls an unstable Tailwind API. To update it (or finish its Dependabot PR):
  1. Run `pnpm --dir web add -D -E @shadcn/lint@<version>`.
  2. Run `pnpm --dir web lint` and verify stderr contains no `[@shadcn/lint]` warning.
  3. If counts changed for a held `shadcn/*` rule on unchanged code, re-record that rule in `web/eslint-suppressions.json` (remove its old entries, run `pnpm --dir web exec eslint --suppress-rule <rule> "src/**/*.{ts,tsx,js,jsx}" "*.{js,ts}" "scripts/**/*.mjs"`, and review the diff). Note that `scripts/ratchet` rejects a total increase against the base branch, so a version bump that raises counts is reviewed and merged by a maintainer.

### Held Effects

A run of a coding agent on the machine of a maintainer removes the effects that `qui/no-direct-effect` holds, one file in each pull request. Nothing in the repository starts a run. ADR 0084 has the reason. One run does these steps:

1. Run `gh pr list --label ratchet-web --state open`. If it lists a pull request, stop.
2. List the files, the fewest effects first: `jq -r 'to_entries | map({f: "web/\(.key)", n: (.value["qui/no-direct-effect"].count // 0)} | select(.n > 0)) | sort_by(.n, .f)[] | "\(.n) \(.f)"' web/eslint-suppressions.json`.
3. Take the first file. If `gh pr list --head "effects/<file>" --state closed --json number,mergedAt` lists a pull request that did not merge, take the next file.
4. Replace up to 3 of its effects as the message of the rule says, and keep the behaviour the same. An effect that the job needs moves into a hook of its own, with a line in `effectHooks`.
5. Lower the entry of the file with `pnpm --dir web exec eslint --prune-suppressions <path of the file below web/>`, for example `src/App.tsx`.
6. Open each page that shows the file in a browser, on the base branch and on the change, and compare what the replaced effects did. A removed effect can change when a component renders, and no test shows that.
7. Open the pull request from the branch `effects/<file>`, with the title `refactor(web): drop effects in <name of the file>` and the labels `ratchet-web` and `web`.

### File Size

An agent reads a whole file into its context, so a large file leaves less room for the task. `.file-size.json` at the root of the repo sets the limit. ADR 0078 has the reason.

Only a maintainer makes `.file-size.json` looser: a higher `max_bytes`, a new `skip` entry, or one extension less. The command fails on such a change, also when a maintainer makes it, and the maintainer merges it past the failed check. If a file is generated, or a move needs a new folder or a new exported name, stop and ask the maintainer.

## Feature Map

`web/feature-map.json` lists each route of the frontend and each dialog that a route loads, with the steps to use it. ADR 0082 has the reason. `make check-feature-map` fails when the list does not match the code, when a route has no steps, and when more dialogs have no steps than on the base branch. It compares with the merge base of `origin/develop`, and the Lint workflow with the base branch of the pull request. `pnpm check:feature-map` in `web/` compares the number of dialogs only when you give it a base, as `--base <commit>`.

- A step is one action of a user, with the address or the name of the control. Follow the steps on a running qui before you commit them.
- A rename or a move of a dialog gives it a new id. Copy its steps from the old id before you run `pnpm feature-map`.

## Exceptions

An exception is a comment that hides the report of a check on its line: `//nolint`, `#nosec`, `//gosec:disable`, and `//exhaustive:ignore` in Go, and `eslint-disable`, `@ts-expect-error`, `@ts-ignore`, and `@ts-nocheck` in the frontend. Two rules apply, and ADR 0079 has the reason.

- **An exception gives its reason on the line.** The `eslint-disable` comments from before the rule are held as a suppressed ESLint rule. `qui/disable-reason` cannot report `/* eslint-disable */` without a rule name, because that comment turns the rule off too. The check below counts that comment.
- **A pull request that adds a new exception needs the approval of a maintainer.** `.github/workflows/exceptions.yml` runs `.github/scripts/count_exceptions.py` on each pull request. The script reads each changed Go, TypeScript, and JavaScript file whole, as it is before and after the pull request, finds its comments with the Go and TypeScript parsers, and compares the exceptions of the two sides. An exception is new when the pull request removes no comment with the same text. So an exception that moves with its code, in its file or to another file, is not new. An exception with a changed text is new, and so is one that takes the place of another exception. When the pull request adds a new exception, the check fails and lists the new ones. The check passes when a maintainer sets the label `exceptions-approved`.

Only a maintainer sets the label, also on a pull request of their own. A coding agent never sets it.

The workflow runs the script of the base branch and reads the files of the pull request only as text, so a pull request cannot change its own check. A change to the script or the workflow takes effect after it merges.
