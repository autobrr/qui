# Test standards

- Prefer table-driven tests and existing fixtures.
- A test writes files with `os.WriteFile(..., 0o600)`. gosec reports a broader mode as G306. When the test needs one, for example for a script that it runs, give the reason in `//nolint:gosec // G306: <reason>`.
- A row that shows the bug or the new behavior must fail against the code before the change. A row that expects no output can pass for the wrong reason, so the table also needs a case that does produce output.
- In API route tests run by Windows CI, wire the dependencies each enabled handler uses and check the expected response. If the route walk allows several outcomes, reject the recovery middleware's panic response. Recovered nil dereferences in route fixtures have triggered Go runtime crashes on Windows (#4060).
- If a helper returns a value that the caller writes as a durable decision, for example a cooldown stamp or a delete, test the caller expression that writes it. A test of the helper alone does not cover that expression.
- To test a qBittorrent timeout or cancellation path, put a `&Client{api: qbt.NewClient(...)}` into `pool.clients` that points at an `httptest` server whose handler waits on `<-r.Context().Done()`. `pool_test.go` has examples. Do not use `NewClientWithTimeout`, because it logs in at once on a detached `context.Background()`. To find a cancellation, use `isContextStopped`, not `errors.Is`. The go-qbittorrent retry wrapper flattens the error, so `errors.Is` does not find `context.Canceled`.
- When testing a qBittorrent capability timeout after TLS login, have the capability stub expire the test context when it receives the request. A short deadline that also covers TLS setup can expire during login on Windows CI.
- A change to a log level, a message text, or a constant needs no test. The reviewer reads the change in the diff. The exception is the log budget test that `docs/standards/logging.md` asks for.
- Do not add a test that does only one of these things:
  - It repeats a type or a constant.
  - It checks that a mock got a call, and checks nothing about the result.
  - It checks that a function returns the error from a dependency without a change.
  - It adds a table row that runs the same branch as another row. The match corpus in `internal/services/crossseed/match_corpus_test.go` is an exception, because it grows freely.
  - It checks a CSS class string or static markup in a frontend test.
- To wait for a goroutine, use a channel. To test code that waits on a timer, run the test in `synctest.Test`, where `time.Sleep` moves a fake clock. "Sleeps in Tests" in `docs/linting.md` describes the check. A real rate limiter or ticker waits like a sleep, so give the test an unlimited one, unless the limit is what it tests. The Windows clock moves in steps of up to 16 ms, so a test that needs a later time sets that time, or outside `synctest.Test` waits for the clock to move as `nextClockStep` in `internal/services/transfer/purge_test.go` does.
- A test that touches a database, also through a store or a service, does not run in `synctest.Test`. On the fake clock, the statement cache closes its statements, and the test fails at random with "statement is closed".
- Before you remove a test, find the commit that added it with `git log -S'<test name>' -- <file>`. If that commit is a bug fix, show that another test catches the same bug.
- A test that needs two real paths on one volume, for example a hardlink source and its destination, makes both under one `t.TempDir()`. An invented path such as `/media` can be on another volume than the temporary folder, and the link then fails on the Windows runner.
- Call `t.TempDir()` before you start a server or a pool that opens files in it. Cleanup runs in reverse order, so the server closes its files before the test removes the folder. Windows does not remove a folder that holds an open file.
- For fixtures whose temp directories must be removable on Windows, stop new background work and wait for requests and workers using fixture files before closing the database or removing the directory. If cleanup relies on `Close` or `Stop`, verify that it waits for those workers.
- Skip a test for a missing capability only on the error that names it, for example Windows error 1314 when the user cannot create a symlink. A skip on `runtime.GOOS` alone also skips the test on a host that has the capability.

## Shared rigs and fixtures

- A hash in a fixture is 40 or 64 hex characters, as `abcdef0123456789abcdef0123456789abcdef01`. `infohash.Parse` (`pkg/infohash`) rejects any other string, and `infohash.ParseAll` turns it into the zero hash, so fixtures such as `hash1` and `hash2` both become the same zero hash. Build one with `fmt.Sprintf("%040x", i)` or `strings.Repeat("a", 40)` in Go, and with `"a".repeat(40)` in the frontend. `make lint-ratchet` (`testhash`) and ESLint `qui/fixture-hash` fail on a new hash that is not hex: "Fixture Hashes" in `docs/linting.md`.
- `qbtstub` (`internal/testutil/qbtstub`) is a fake qBittorrent WebUI on `httptest`. `qbtstub.New(t, savePath)` starts it, `Add` puts a torrent in it, and its exported fields make it fail, lag, or answer like another qBittorrent version.
- `testService` (`internal/services/crossseed/service_fixture_test.go`) builds a cross-seed `Service` from `Parts` and fills each part that the test leaves nil with an empty fake.
- `newPermissionRig` (`internal/api/server_permissions_test.go`) serves the whole API router on `httptest` with test dependencies, for a test that calls a route as an API key or a browser session.
