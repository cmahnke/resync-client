#!/bin/bash
#
# Capture desktop app screenshots for the GitHub Pages landing page.
#
# The app auto-fills the URL and runs discovery when launched with --url, so no
# UI automation is needed: states are captured by launching the app with
# different URLs and taking window screenshots at fixed delays. Captured frames
# should be verified visually (the discovery shot is timing-sensitive).
#
# Requirements:
#   - macOS with Xcode CLT (swift) and the Rust toolchain
#   - Screen Recording permission for the invoking terminal app
#
# Usage: scripts/capture-screenshots.sh [--no-build] [--url https://projektemacher.org/]
#
# Output: public/screenshots/gui-{discovery,resources,changes}.png

set -euo pipefail

URL="https://projektemacher.org/"
BUILD=1
DISCOVERY_SHOT_DELAY="${DISCOVERY_SHOT_DELAY:-2}"
LOADED_SHOT_DELAY="${LOADED_SHOT_DELAY:-45}"
CHANGES_SHOT_DELAY="${CHANGES_SHOT_DELAY:-12}"
while [ $# -gt 0 ]; do
  case "$1" in
    --url)
      URL="$2"
      shift 2
      continue
      ;;
    --url=*) URL="${1#--url=}" ;;
    --no-build) BUILD=0 ;;
  esac
  shift
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/public/screenshots"
APP_DEBUG="$ROOT/gui/src-tauri/target/debug/bundle/macos/ResourceSync Client.app"
APP_RELEASE="$ROOT/gui/src-tauri/target/release/bundle/macos/ResourceSync Client.app"
mkdir -p "$OUT"

if [ "$BUILD" = 1 ]; then
  echo "==> building packages"
  (cd "$ROOT" && npm run build:packages)
  echo "==> building desktop app (debug)"
  (cd "$ROOT" && npm run tauri:build -w resync-gui -- --debug --bundles app)
fi

APP="$APP_DEBUG"
[ -d "$APP" ] || APP="$APP_RELEASE"
[ -d "$APP" ] || {
  echo "error: no app bundle found (build first)" >&2
  exit 1
}

window_id() {
  swift -e '
import CoreGraphics
import Foundation
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
for w in list {
    let owner = (w[kCGWindowOwnerName as String] as? String ?? "").lowercased()
    let name = (w[kCGWindowName as String] as? String ?? "").lowercased()
    if owner.contains("resourcesync") || name.contains("resourcesync") {
        if let id = w[kCGWindowNumber as String] as? Int, (w[kCGWindowLayer as String] as? Int) == 0 {
            print(id)
            break
        }
    }
}'
}

launch() {
  echo "==> launching: $APP --args --url $1"
  pkill -f resync-gui 2>/dev/null || true
  sleep 1
  open "$APP" --args --url "$1"
  for _ in $(seq 1 30); do
    WIN_ID="$(window_id | head -1)"
    [ -n "$WIN_ID" ] && break
    sleep 1
  done
  [ -n "$WIN_ID" ] || {
    echo "error: could not determine window id" >&2
    exit 1
  }
  echo "==> window id $WIN_ID"
}

capture() {
  echo "==> capturing $1"
  screencapture -x -l "$WIN_ID" "$OUT/$1"
}

# 1 + 2. full source: busy overlay during discovery, then loaded resources view
launch "$URL"
sleep "$DISCOVERY_SHOT_DELAY"
capture "gui-discovery.png"
sleep "$LOADED_SHOT_DELAY"
capture "gui-resources.png"

# 3. changes view: fixture source exposing only a change list, so the app
#    auto-opens the Changes tab
echo "==> starting fixture source"
FIXTURE_PORT="${FIXTURE_PORT:-8765}" node "$ROOT/scripts/capture-fixture.mjs" >"$ROOT/public/screenshots/.fixture.log" 2>&1 &
FIXTURE_PID=$!
trap 'kill "$FIXTURE_PID" 2>/dev/null || true' EXIT
sleep 1
launch "http://127.0.0.1:${FIXTURE_PORT:-8765}/"
sleep "$CHANGES_SHOT_DELAY"
capture "gui-changes.png"

pkill -f resync-gui 2>/dev/null || true
kill "$FIXTURE_PID" 2>/dev/null || true
trap - EXIT
rm -f "$ROOT/public/screenshots/.fixture.log"
echo "==> done: $OUT"
ls -la "$OUT"
