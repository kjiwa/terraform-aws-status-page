#!/bin/sh
# Initializes, validates and tests every module under modules/ with terraform,
# stopping at the first failure.
#
#   ./ci-modules.sh
set -eu

readonly LOG_PREFIX="ci-modules"

SCRIPT_DIR="$(
  unset CDPATH
  cd -- "$(dirname -- "$0")" && pwd
)"
readonly SCRIPT_DIR
REPO_ROOT="$(dirname -- "$SCRIPT_DIR")"
readonly REPO_ROOT
# shellcheck source=common.sh
. "$SCRIPT_DIR/common.sh"

main() {
  [ "$#" -eq 0 ] || usage
  require terraform
  for _main_dir in "$REPO_ROOT"/modules/*/; do
    _main_module="${_main_dir%/}"
    printf '%s\n' "== ${_main_module##*/} =="
    terraform -chdir="$_main_module" init -backend=false -input=false
    terraform -chdir="$_main_module" validate
    terraform -chdir="$_main_module" test
  done
}

main "$@"
