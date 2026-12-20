# Screen audit

Walks every screen and state of a CI-built desktop app and saves a screenshot of each, for a human (or agent)
review of layout and copy. It drives the unmodified app: WebKitWebDriver on Linux, WebView2 over CDP on Windows.
Nothing is built from source.

Output: `test-results/screen-audit/shots/NN-screen-state[-windows].png` (`-pN` = next scroll segment of a long
screen, `-960` = 960x640 window, `-desktop` = whole screen, which shows browsers, Explorer or native dialogs the
app opened), plus `walk-log.jsonl` (every step, its title, errors) and `states.jsonl` (the controls and text of
each state).

## Linux (local, headless)

```sh
# 1. a build: any CI run with the hoi4-mod-setup-ci-linux-x64 artifact (or --branch <name> for the newest one)
APP_BINARY="$(scripts/screen_audit/fetch-build.sh <run-id>)"
# 2. walk it under Xvfb (never the desktop session: no WAYLAND_DISPLAY, private XDG_RUNTIME_DIR, GDK_BACKEND=x11)
APP_BINARY="$APP_BINARY" scripts/screen_audit/run-linux.sh scripts/screen_audit/walk.mjs
#    one part only: ... walk.mjs --only home,providers   (home, providers, signin, flow, manage, account, help,
#    chat, import, errors)
```

Needs `xvfb-run`, `dbus-run-session`, `import` (ImageMagick), `xdotool` and WebKitWebDriver from
`webkit2gtk-driver` matching the installed `libwebkit2gtk-4.1-0`. Without root, unpack it instead:
`apt-get download webkit2gtk-driver && dpkg -x webkit2gtk-driver_*.deb wkd` and set
`WEBKIT_DRIVER=$PWD/wkd/usr/bin/WebKitWebDriver`.

Every URL or folder the app asks to open is written to `test-results/screen-audit/run/opened.log` instead of being
opened (a per-profile `mimeapps.list` points http, https and folders at a logger), so no browser or file manager
starts.

## Windows and Linux in CI

`.github/workflows/screen-audit.yml` runs on a push to `tools/screen-audit` (build from `BUILD_RUN_ID`) or by
hand with a build run id:

```sh
gh workflow run screen-audit.yml -R klimPaskov/HOI4-Mod-Setup --ref tools/screen-audit -f build_run_id=<run-id>
gh run download <audit-run-id> -R klimPaskov/HOI4-Mod-Setup -n screen-audit-windows -D shots-windows
```

The AI planning step uses the loopback model fixture from `released_e2e_support.mjs`. No real account, key or
password is used; sign-in buttons are pressed only to record what they open.
