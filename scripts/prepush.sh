#!/bin/sh
set -eu

base=$(git merge-base origin/develop HEAD 2>/dev/null || true)
if [ -z "$base" ]; then
	echo "prepush: no merge base with origin/develop. Run: git fetch origin develop" >&2
	exit 1
fi

changed=$({ git -c core.quotePath=false diff --no-renames --name-only "$base"; git -c core.quotePath=false ls-files --others --exclude-standard; } | sort -u)
if [ -z "$changed" ]; then
	echo "prepush: no changed file since the origin/develop merge base."
	exit 0
fi

pick() {
	printf '%s\n' "$changed" | grep -E "$1" || true
}

code=$(printf '%s\n' "$changed" | grep -vE '\.mdx?$|^documentation/|^docs/|^\.github/|^scripts/triage/|^scripts/.*\.(sh|py|txt)$' || true)
web=$(printf '%s\n' "$code" | grep '^web/' || true)
go=$(printf '%s\n' "$code" | grep -v '^web/' || true)

failed() {
	echo "prepush: failed step: $1" >&2
	exit 1
}

tree_state() {
	{ git status --porcelain --untracked-files=all; git diff HEAD --binary; git ls-files --others --exclude-standard | git hash-object --stdin-paths; } | git hash-object --stdin
}

step() {
	name=$1
	shift
	echo "prepush: step $name"
	before=$(tree_state)
	"$@" || failed "$name"
	if [ "$(tree_state)" != "$before" ]; then
		git status --short >&2
		echo "prepush: $name changed files. Review and commit them, then run make prepush again." >&2
		failed "$name"
	fi
}

lint_workflow() {
	if ! command -v actionlint >/dev/null 2>&1; then
		echo "prepush: a workflow changed, and actionlint is not installed. Install it: go install github.com/rhysd/actionlint/cmd/actionlint@latest" >&2
		return 1
	fi
	actionlint "$1"
}

script_files='^\.github/workflows/.*\.ya?ml$|\.sh$|\.m?js$|\.cjs$'

check_script_files() {
	pick "$script_files" | while read -r file; do
		[ -f "$file" ] || continue
		case "$file" in
		.github/workflows/*) lint_workflow "$file" || exit 1 ;;
		*.sh) bash -n "$file" || exit 1 ;;
		documentation/*.js) ;;
		*) node --check "$file" || exit 1 ;;
		esac
	done
}

go_test() (
	export TZ=UTC
	if [ "$(uname -s)" = Linux ]; then
		go mod download || return 1
		if go run ./scripts/noegress true; then
			go run ./scripts/noegress go test -count=1 "$@"
			return
		fi
		echo "prepush: the loopback-only sandbox of scripts/noegress cannot start on this machine, so the Go tests run with network access. CI runs them in the sandbox." >&2
	fi
	go test -count=1 "$@"
)

test_changed_go_packages() {
	packages=$(printf '%s\n' "$go" | grep '\.go$' | while read -r file; do
		dir=$(dirname "$file")
		if [ -d "$dir" ] && go list "./$dir" >/dev/null 2>&1; then echo "./$dir"; fi
	done | sort -u)
	if [ -z "$packages" ]; then
		echo "prepush: no changed Go package to test."
		return 0
	fi
	# shellcheck disable=SC2086
	go_test $packages
}

docs_test_hits() {
	pick '^documentation/|^docs/' | while read -r file; do
		git grep -n -F "$file" -- '*_test.go' 'web/src/*.test.ts' 'web/src/*.test.tsx' || true
	done | sort -u
}

test_docs_readers() {
	files=$(docs_test_hits | cut -d: -f1 | sort -u)
	packages=$(printf '%s\n' "$files" | grep '_test\.go$' | while read -r file; do echo "./$(dirname "$file")"; done | sort -u)
	if [ -n "$packages" ]; then
		# shellcheck disable=SC2086
		go_test $packages || return 1
	fi
	web_tests=$(printf '%s\n' "$files" | grep '^web/' | sed 's#^web/##')
	if [ -n "$web_tests" ]; then
		# shellcheck disable=SC2086
		(cd web && pnpm exec vitest run $web_tests)
	fi
}

step check-mojibake make check-mojibake
if [ -n "$(pick "$script_files")" ]; then
	step check-script-files check_script_files
fi
if [ -n "$(pick '^\.github/workflows/')" ]; then
	step workflow-tests go test -count=1 ./scripts/workflows/
fi
if [ -n "$(pick '^docs/adr/')" ]; then
	step adr-numbers go test -count=1 ./scripts/adr/
fi
if [ -n "$(pick '^\.github/scripts/|^scripts/triage/')" ]; then
	step github-script-tests python3 -m unittest discover -s .github/scripts -p 'test_*.py'
fi
if [ -n "$(docs_test_hits)" ]; then
	step docs-tests test_docs_readers
fi
if [ -n "$go" ] || [ -n "$(pick '^web/src/i18n/locales/en/automations\.json$|\.generated\.ts$|^documentation/docs/_partials/_automations-json-reference\.mdx$')" ]; then
	step generate make generate
fi

if [ -z "$code" ]; then
	echo "prepush: passed. Only docs, .github/, and script files changed, so the Go and web checks are not needed."
	exit 0
fi

step fmt make fmt
if [ -n "$go" ]; then
	step gofix-changed make gofix-changed
	step lint-go make lint-go
	step lint-deadcode make lint-deadcode
fi
if [ -n "$web" ]; then
	step lint-web make lint-web
fi
step lint-ratchet make lint-ratchet
if [ -n "$web" ]; then
	step typecheck-frontend make typecheck-frontend
	step check-i18n make check-i18n
	step check-feature-map make check-feature-map
fi
if [ -n "$go" ]; then
	step test-changed-go-packages test_changed_go_packages
fi
step test-frontend-changed make test-frontend-changed
echo "prepush: passed. Before the final report, also run: make build"
