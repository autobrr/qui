---
status: accepted
date: 2026-12-10
---

# The nightly Windows job runs only the tests written for Windows

`windows-tests.yml` runs once a night on `develop`, and on a branch when a maintainer starts it. It runs only the tests in `*_windows_test.go` files, each in its own package. It no longer runs the rest of the test suite on Windows. A pull request still gets one Windows check: `lint.yml` compiles and vets every package and its tests on a Windows runner.

From 2026-10-23 (#3078), the whole suite ran on Windows for each pull request that changed Go code. Between 2026-11-10 and 2026-11-24 that step failed 62 times, and at least 20 of those passed on a rerun of the same commit. On 2026-11-24 the suite moved to a nightly run (#4461). Of the 16 nightly runs from 2026-11-25 to 2026-12-10, 1 passed, and no issue tracked the other 15.

The run of 2026-12-10 failed for five reasons, and four of them were in tests that no one wrote for Windows:

- Four packages needed more than the 2 minutes that the job gives a package.
- Two generated files had no line-ending pin, so the Windows checkout gave them CRLF and three byte-for-byte tests failed.
- One test compared the text of a Linux error.
- One Transfer test used a folder name that ends in a dot, which Windows cannot create. This is the one failure that a user can meet.

Tests are written on Linux, 356 commits merged in the two weeks after v1.37.0, and none of them ran on Windows before it merged. So the whole suite goes red on Windows again soon after each repair, and a job that is always red hides the failure that matters. By the maintainer's count, about 2% of qui users run Windows.

The tests in `*_windows_test.go` files are the ones that a person wrote for Windows. On 2026-12-10 these are 72 tests in 27 files of 16 packages. They cover the code that deletes files, builds link trees, and starts programs on Windows: the orphan scan, Dir Scan, hardlink and reflink trees, path rules, and External Programs. No other job runs that code.

## Consequences

- Supersedes ADR 0088.
- A test that can pass only on Windows goes in a `*_windows_test.go` file. A test in another file that skips itself off Windows never runs in CI.
- The job runs the tests from PowerShell. A test started from Git Bash on the runner can read a file past a deny entry of its own user, and `TestValidatePartialPoolPathInsideRootWindowsMetadataAccess` needs that entry to hold.
- A bug in shared code that shows only on Windows has no test run. A user finds it.
- A red nightly run blocks no merge and no release. Read the newest run before a release tag.
- For a pull request that changes Windows-only code, a maintainer runs the job on the branch: `gh workflow run windows-tests.yml --ref <branch>`.

## Considered options

- **Keep the whole suite and repair each failure.** Rejected. That is the state that gave 1 passing run in 16.
- **Remove the Windows tests.** Rejected. The Windows-only code, among it the orphan scan, which deletes files, would run in no job.
- **Run the whole suite only for the packages with Windows-only files.** Rejected. Four of the six packages that failed on 2026-12-10 are among them, with the cross-seed and API packages.
- **Remove the compile check too.** Rejected. GoReleaser builds the Windows binary only on a tag and on a push to `develop`, and it compiles no test file.
