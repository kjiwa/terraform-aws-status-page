#!/bin/sh
# Commits a rebuilt status page bundle to the branch in BRANCH and pushes it,
# as the GitHub App in APP_SLUG. Does nothing when the bundle is unchanged.
set -eu

readonly BUNDLE='modules/status/dist/status.html'

_commit() {
  _commit_bot="${APP_SLUG}[bot]"
  _commit_id=$(gh api "users/$APP_SLUG%5Bbot%5D" --jq .id) || exit 1
  # The marker lets Dependabot rebase over this commit.
  git -c user.name="$_commit_bot" \
    -c user.email="$_commit_id+$_commit_bot@users.noreply.github.com" \
    commit --quiet -m 'Rebuild the status page bundle' -m '[dependabot skip]' -- "$BUNDLE"
}

main() {
  : "${BRANCH:?}" "${APP_SLUG:?}"
  _main_changes=$(git status --porcelain -- "$BUNDLE") || exit 1
  if [ -z "$_main_changes" ]; then
    printf 'bundle unchanged\n'
    return 0
  fi
  _commit
  git push origin "HEAD:refs/heads/$BRANCH"
}

main "$@"
