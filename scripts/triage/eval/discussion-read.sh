#!/usr/bin/env bash
# Stand-in for .github/scripts/discussion-read.sh in a triage eval run. It
# prints the same JSON from the frozen world in $QUI_EVAL_WORLD. The snapshot
# does not record which comments are hidden, so it prints them all.
set -euo pipefail
[[ $# -eq 1 && "$1" =~ ^[0-9]+$ ]] || { echo "Error: usage: discussion-read.sh <number>" >&2; exit 1; }
jq -e --argjson n "$1" '
  def post: {author: (.author.login // "ghost"), role: .authorAssociation, createdAt, url, body};
  .discussions[] | select(.number == $n)
  | {number, title, body, createdAt, closed, stateReason, category,
     author: (.author.login // "ghost"),
     labels: [.labels[].name],
     comments: [.comments.nodes[] | post + {replies: [.replies.nodes[]? | post]}]}
' "$QUI_EVAL_WORLD" || { echo "Error: no discussion #$1" >&2; exit 1; }
