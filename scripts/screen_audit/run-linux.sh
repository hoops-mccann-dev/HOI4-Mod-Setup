#!/usr/bin/env bash
# Runs a harness script against the real CI-built Linux app, headless under Xvfb.
# Never touches WSLg: no WAYLAND_DISPLAY, a private XDG_RUNTIME_DIR, GDK_BACKEND=x11, DISPLAY from xvfb-run (:99+).
#   scripts/screen_audit/run-linux.sh scripts/screen_audit/walk.mjs [--only phase,...]
# APP_BINARY: the unpacked app (fetch-build.sh prints it). WEBKIT_DRIVER: WebKitWebDriver (default /usr/bin).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${SCREEN_AUDIT_ROOT:-$HERE/../../test-results/screen-audit}"; mkdir -p "$ROOT/run"; ROOT="$(cd "$ROOT" && pwd)"
SCRIPT="${1:?script}"; shift || true
RT="$(mktemp -d "$ROOT/run/xdg-runtime.XXXXXX")"; chmod 700 "$RT"
# xdg-document-portal may leave a FUSE mount behind; unmount old ones and drop their folders.
for old in "$ROOT"/run/xdg-runtime*; do [ "$old" = "$RT" ] && continue; fusermount -u "$old/doc" 2>/dev/null || true; rm -rf "$old" 2>/dev/null || true; done
exec env -i \
  HOME="$HOME" PATH="/usr/bin:/bin:/usr/local/bin" LANG="${LANG:-C.UTF-8}" \
  XDG_RUNTIME_DIR="$RT" GDK_BACKEND=x11 NO_AT_BRIDGE=1 \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 \
  SCREEN_AUDIT_SHOTS="${SCREEN_AUDIT_SHOTS:-}" \
  SCREEN_AUDIT_ROOT="$ROOT" \
  WEBKIT_DRIVER="${WEBKIT_DRIVER:-/usr/bin/WebKitWebDriver}" \
  APP_BINARY="${APP_BINARY:?set APP_BINARY to the unpacked app (see fetch-build.sh)}" \
  xvfb-run -a -s "-screen 0 1920x1080x24" dbus-run-session -- \
  node "$SCRIPT" "$@"
