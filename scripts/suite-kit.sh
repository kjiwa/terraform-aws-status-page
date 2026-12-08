#!/bin/sh
# Keeps the e2e suite's copy of the suite kit equal to the passkey-portal
# release named in suite-kit.ref.
#
#   ./suite-kit.sh           writes the fixture from that release
#   ./suite-kit.sh --check   fails when the fixture differs from it
set -eu

readonly PROGRAM="${0##*/}"
readonly FIXTURES="${0%/*}/../build/web/tests/fixtures"
readonly SOURCE='https://raw.githubusercontent.com/kjiwa/terraform-aws-passkey-portal'

_usage() {
  printf 'usage: %s [--check]\n' "$PROGRAM" >&2
}

_fetch() {
  _fetch_ref="$(cat "$FIXTURES/suite-kit.ref")"
  curl --fail --silent --show-error --max-time 30 "$SOURCE/$_fetch_ref/web/suite.css"
}

_check() {
  _check_kit="$(_fetch)" || exit 1
  if ! printf '%s\n' "$_check_kit" | cmp -s - "$FIXTURES/suite-kit.css"; then
    printf '%s: suite-kit.css differs from the release in suite-kit.ref; run %s\n' "$PROGRAM" "$PROGRAM" >&2
    exit 1
  fi
}

_write() {
  _write_kit="$(_fetch)" || exit 1
  printf '%s\n' "$_write_kit" >"$FIXTURES/suite-kit.css.tmp.$$"
  mv -f "$FIXTURES/suite-kit.css.tmp.$$" "$FIXTURES/suite-kit.css"
}

main() {
  if ! command -v curl >/dev/null 2>&1; then
    printf 'curl is required but not installed\n' >&2
    exit 1
  fi
  case "${1:-}" in
    "") _write ;;
    --check) _check ;;
    *)
      _usage
      exit 2
      ;;
  esac
}

main "$@"
