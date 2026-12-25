#!/usr/bin/env bash
#
# Prints one discussion of this repository as JSON for the triage agent, without
# the comments that a maintainer hid. `gh discussion view` returns hidden
# comments and does not mark them.
#
# Usage: ./.github/scripts/discussion-read.sh <number>
#
# `role` is the author association: OWNER, MEMBER, and COLLABORATOR are
# maintainers. A hidden comment stays, without its text, only when it has a
# visible reply.
set -euo pipefail

die() { echo "Error: $*" >&2; exit 1; }

[[ $# -eq 1 && "$1" =~ ^[0-9]+$ ]] || die "usage: discussion-read.sh <number>"
REPO="${GITHUB_REPOSITORY:-}"
[[ "$REPO" == */* && "$REPO" != */*/* ]] || die "GITHUB_REPOSITORY must be owner/repo"

# shellcheck disable=SC2016 # GraphQL variables, not shell vars
pages=$(gh api graphql --paginate \
  -f owner="${REPO%%/*}" -f name="${REPO##*/}" -F n="$1" \
  -f query='query($owner:String!,$name:String!,$n:Int!,$endCursor:String){repository(owner:$owner,name:$name){discussion(number:$n){number title body createdAt closed stateReason author{login} category{name slug} labels(first:100){nodes{name}} comments(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{...post replies(last:100){totalCount nodes{...post}}}}}}} fragment post on DiscussionComment{author{login} authorAssociation createdAt url isMinimized body}')

jq -s '
  def post: {author: (.author.login // "ghost"), role: .authorAssociation, createdAt, url, body};
  (.[0].data.repository.discussion) as $d
  | $d + {
      author: ($d.author.login // "ghost"),
      labels: [$d.labels.nodes[].name],
      comments: [
        .[].data.repository.discussion.comments.nodes[]
        | (.replies.totalCount - (.replies.nodes | length)) as $older
        | [.replies.nodes[] | select(.isMinimized | not) | post] as $replies
        | select((.isMinimized | not) or ($replies | length > 0))
        | post
          + (if .isMinimized then {body: "(hidden by a maintainer)"} else {} end)
          + {replies: $replies}
          + (if $older > 0 then {olderRepliesNotShown: $older} else {} end)
      ]
    }' <<<"$pages"
