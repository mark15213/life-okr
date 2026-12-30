#!/usr/bin/env bash
# Build and install the Apple Reminders bridge on this Mac.
# Reads DASHBOARD_URL and REMINDERS_SYNC_SECRET from .env.local.
# --build-only compiles into mac/reminders-bridge/build and changes nothing else.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="${PROJECT_DIR}/mac/reminders-bridge"
BUILD="${SOURCE}/build/Hustle Reminders.app"
LABEL="com.life-okr.reminders-bridge"

rm -rf "$BUILD"
mkdir -p "$BUILD/Contents/MacOS"
cp "$SOURCE/Info.plist" "$BUILD/Contents/Info.plist"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" \
    "$SOURCE/main.swift" -o "$BUILD/Contents/MacOS/HustleReminders"

# A real identity keeps the Reminders permission across rebuilds; ad-hoc signing asks again.
IDENTITY="$(security find-identity -v -p codesigning | awk '/Apple Development|Developer ID Application/ {print $2; exit}')"
codesign --force --sign "${IDENTITY:--}" "$BUILD"
echo "✅ Built $BUILD"
[[ "${1:-}" == "--build-only" ]] && exit 0

env_value() {
    sed -n "s/^$1=//p" "$PROJECT_DIR/.env.local" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}
URL="$(env_value DASHBOARD_URL)"
SECRET="$(env_value REMINDERS_SYNC_SECRET)"
if [[ -z "$URL" || -z "$SECRET" ]]; then
    echo "❌ Set DASHBOARD_URL and REMINDERS_SYNC_SECRET in .env.local first" >&2
    exit 1
fi

DATA="${HOME}/Library/Application Support/HustleReminders"
LOG_DIR="${HOME}/.local/state/life-okr"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
APP="${HOME}/Applications/Hustle Reminders.app"
mkdir -p "$DATA" "$LOG_DIR" "${HOME}/Applications" "${HOME}/Library/LaunchAgents"

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
rm -rf "$APP"
cp -R "$BUILD" "$APP"
(umask 077 && URL="$URL" SECRET="$SECRET" /usr/bin/python3 -c \
    'import json,os; print(json.dumps({"url": os.environ["URL"], "secret": os.environ["SECRET"]}))' > "$DATA/config.json")
chmod 600 "$DATA/config.json"
sed -e "s|__BIN__|${APP}/Contents/MacOS/HustleReminders|" -e "s|__LOG__|${LOG_DIR}/reminders-bridge.log|" \
    "$PROJECT_DIR/scripts/${LABEL}.plist.template" > "$PLIST"
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "✅ Installed ${LABEL}. Allow access to Reminders when macOS asks."
echo "   log:    ${LOG_DIR}/reminders-bridge.log"
echo "   remove: launchctl bootout gui/$(id -u)/${LABEL} && rm \"$PLIST\""
