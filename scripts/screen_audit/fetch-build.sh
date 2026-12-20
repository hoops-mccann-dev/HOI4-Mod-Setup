#!/usr/bin/env bash
# Download a CI-built Linux app and unpack its .deb payload, without installing anything.
#   scripts/screen_audit/fetch-build.sh <run-id> [artifact-name]   -> builds/<run-id>/   (prints the binary path)
#   scripts/screen_audit/fetch-build.sh --branch <branch>          -> newest run on that branch that has the artifact
set -euo pipefail
ROOT="${SCREEN_AUDIT_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)/test-results/screen-audit}"
REPO=klimPaskov/HOI4-Mod-Setup
NAME="${2:-hoi4-mod-setup-ci-linux-x64}"
if [ "${1:-}" = "--branch" ]; then
  for id in $(gh run list -R "$REPO" -b "$2" -w CI -L 10 --json databaseId --jq '.[].databaseId'); do
    if gh api "repos/$REPO/actions/runs/$id/artifacts" --jq '.artifacts[]|select(.expired==false)|.name' | grep -qx "hoi4-mod-setup-ci-linux-x64"; then RUN=$id; break; fi
  done
  NAME=hoi4-mod-setup-ci-linux-x64
  : "${RUN:?no CI run with a Linux build on branch $2}"
else
  RUN="${1:?run id}"
fi
DEST="$ROOT/builds/$RUN"
if [ ! -d "$DEST/artifact" ]; then
  mkdir -p "$DEST"
  gh run download "$RUN" -R "$REPO" -n "$NAME" -D "$DEST/artifact" >&2
fi
DEB="$(find "$DEST/artifact/packages/deb" -maxdepth 1 -name '*.deb' | head -1)"
if [ ! -x "$DEST/root/usr/bin/hoi4-mod-setup" ]; then rm -rf "$DEST/root"; dpkg-deb -x "$DEB" "$DEST/root"; fi
echo "$DEST/root/usr/bin/hoi4-mod-setup"
