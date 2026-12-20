# Commits and pull requests

## Before each commit

- Review the diff for over-engineering: remove speculative config, unused states, single-caller layers, and duplicate helpers.
  - When a published spec or format defines the logic, keep the well-proven library. See `docs/standards/simplicity.md`.

## Review feedback

Before you post or apply a review suggestion that changes or removes a code branch, show in a test or a trace the input that the branch guards. A simplification that reads cleaner can still drop a case that the old guard handled.

## Documentation

- Before you open a PR or add commits to one, review the complete PR diff for documentation needs. If the diff needs Docusaurus documentation, update `documentation/docs/` in the same PR. State in the final report whether you updated the documentation or why no update was needed.
- When available, use the `simple-english`, `unslop`, and `stop-slop` skills for documentation prose.
- Keep `README.md` concise; put feature deep-dives in `documentation/docs/`.
- Netlify builds getqui.com from `main`, so a docs change merged to `develop` goes live with the next release, or earlier through a PR to `main` that cherry-picks the squashed commit (`main` is protected). After that PR merges, a maintainer merges `main` into `develop`.
- A pull request writes no release notes page. `release-notes.yml` writes `documentation/blog/` from the published GitHub release, and the maintainer writes its Highlights. Text that users should read in the release notes goes in the Breaking change or Behaviour change section of the PR body.
- Internal notes live in `docs/`. Git ignores `docs/` except the paths that `.gitignore` allows. To commit a new note, add a `!docs/<file>` line to `.gitignore`.

## Title, body, and labels

- Fill `.github/pull_request_template.md` into the PR body; `gh pr create --body` does not auto-fill it.
- Only a maintainer sets `BREAKING CHANGE`, `exceptions-approved`, and `bench-approved`.

## What CI runs

CI runs `go test -race -timeout 20m` in `release.yml` on pull requests, on pushes to `main` and `develop`, and on tags. A change that touches only paths in the `paths-ignore` list of `release.yml` skips it. `lint.yml` runs `go vet ./...` on Windows for each PR that changes Go code, `go.mod`, `go.sum`, or `lint.yml`, which compiles each package and its tests. No PR runs the tests on Windows: `windows-tests.yml` runs only the tests in `*_windows_test.go` files, natively on Windows, once a night on `develop` (ADR 0123). A test that can pass only on Windows goes in such a file, because no job runs the other tests on Windows. For a PR that changes Windows-only code, a maintainer can run it on the branch with `gh workflow run windows-tests.yml --ref <branch>`. `test.yml` runs the Postgres tests and the migration parity check on a PR that changes Go code, `go.mod`, `go.sum`, `internal/database/`, the `Makefile`, or `test.yml`. It runs the automations docs JSON examples test and the generated files test on those PRs too, and on a PR that changes only the automations docs or their generated files.

`mutation.yml` mutates the changed Go lines of each pull request (ADR 0085). Some minutes after the pull request opens, and after each push, it posts each line with a mutant that no test catches as a review thread, which says how to answer it. A pull request from a fork gets the list only in the job summary. Do not run `make mutation` on your machine: wait for the threads.

When fixing a Windows CI failure, rerun the affected test on native Windows. When a change affects Windows runtime behavior, run a focused native check before merge. This includes shared code whose behavior depends on Windows paths, file locking, cleanup, or subprocess startup. Record the tested revision, Windows environment, command, and result, or link the native run.

## Screenshots

To show screenshots or recordings in a pull request:

1. Turn on incognito mode (or use demo/synthetic data) before capturing, and mask passkeys, announce URLs, and API keys.
2. Save the PR body beside the captures, reference each capture by relative path (for example `![Before: wrapped bar](./before.png)`), and pass each file with `--attach` to `gh pr create` or `gh pr edit`. `gh` uploads the assets and rewrites the links in the body.
3. For supporting detail that would crowd the PR body (benchmark tables, multi-step walkthroughs, matrices), publish a PR artifact with `gh pr-artifact publish` and link it from the testing section.
4. Only use a private `https://bin.getqui.com` Paste when a capture must show real unmasked torrent data for maintainers only.
