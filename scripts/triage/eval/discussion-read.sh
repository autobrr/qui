#!/usr/bin/env bash
# Stand-in for .github/scripts/discussion-read.sh in a triage eval run. The
# snapshot holds no hidden comments, so it reads through the gh stand-in.
set -euo pipefail
[[ $# -eq 1 && "$1" =~ ^[0-9]+$ ]] || { echo "Error: usage: discussion-read.sh <number>" >&2; exit 1; }
exec gh discussion view "$1" --limit 100 --json number,title,body,createdAt,closed,stateReason,author,category,labels,comments
