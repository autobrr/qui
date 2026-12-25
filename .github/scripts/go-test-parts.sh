#!/usr/bin/env bash
# Tests Go packages whose tests run one after another. It splits the tests of
# each package into parts and runs as many parts at once as there are cores.
#
# usage: go-test-parts.sh <coverage folder> <package folder>=<parts>[/even|/odd]...
#
# /even and /odd run half of the parts, so that two runners share a package.
#
# The test binary lists its own tests, and each test goes to exactly one part.
set -euo pipefail

coverage=$(realpath "$1")
shift
work=$(mktemp -d)
packages=()
for entry in "$@"; do packages+=("${entry%=*}"); done
go test -c -race -covermode=atomic -o "$work/" "${packages[@]}"

# Each line holds the parts with the same number, so that the parts of one
# package do not all start at once.
jobs="$work/jobs"
for entry in "$@"; do
  package=${entry%=*} spec=${entry##*=} name=$(basename "$package")
  parts=${spec%/*} first=0 step=1
  case "$spec" in
    */even) step=2 ;;
    */odd) first=1 step=2 ;;
    */*) echo "unknown half: $entry" >&2 && exit 2 ;;
  esac
  binary="$work/$name.test"
  (cd "$package" && "$binary" -test.list .) | grep -E '^(Test|Fuzz|Example)' >"$work/$name.list"
  for ((part = first; part < parts; part += step)); do
    awk -v parts="$parts" -v part="$part" 'NR % parts == part' "$work/$name.list" |
      paste -sd'|' | sed 's/.*/^(&)$/' >"$work/$name.$part.run"
    printf '%d %s %s\n' "$part" "$package" "$name" >>"$jobs"
  done
done

run_part() {
  local part=$1 package=$2 name=$3 status=0 log
  log="$work/$name.$part.log"
  (cd "$package" && "$work/$name.test" -test.v -test.paniconexit0 -test.timeout=20m \
    -test.run="$(<"$work/$name.$part.run")" \
    -test.coverprofile="$coverage/coverage-$name-$part.out") >"$log" 2>&1 || status=$?
  {
    flock 9
    echo "::group::$package, part $part: exit $status after ${SECONDS}s"
    cat "$log"
    echo "::endgroup::"
    if ((status != 0)); then
      grep -E -A20 '^\s*--- FAIL|^panic:|WARNING: DATA RACE' "$log" | head -200 || true
      echo "::error::$package, part $part failed with exit $status"
    fi
  } 9>"$work/lock"
  return "$status"
}
export -f run_part
export work coverage

sort -n "$jobs" | xargs -P "$(nproc)" -L 1 bash -c 'run_part "$@"' _
