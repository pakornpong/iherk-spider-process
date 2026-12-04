#!/bin/bash
# Builds "Spider Process.app" — a native window around the web app.
#
#   macos/build-app.sh             build into dist/
#   macos/build-app.sh --install   also copy it to ~/Applications
#
# The app points at THIS project folder and the node used to run the build,
# so rebuild if you move the folder or switch node versions.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="Spider Process"
APP="$ROOT/dist/$NAME.app"
NODE_BIN="${SPIDER_NODE:-$(command -v node)}"
PORT="${SPIDER_PORT:-$(grep -E '^SPIDER_PORT=' "$ROOT/.env" 2>/dev/null | cut -d= -f2 | tr -d '"' || true)}"
PORT="${PORT:-4300}"
VERSION="$(node -p "require('$ROOT/package.json').version")"

node_major="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [ "$node_major" -lt 22 ]; then
  echo "ต้องใช้ Node 22.6+ (ตอนนี้ $NODE_BIN เป็น $("$NODE_BIN" -v)) — ตั้ง SPIDER_NODE=/path/to/node" >&2
  exit 1
fi

# The page must be built: the server serves public/index.html.
(cd "$ROOT" && npm run -s build)

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "→ compiling"
swiftc -O -o "$APP/Contents/MacOS/SpiderProcess" "$ROOT/macos/SpiderProcess.swift" \
  -framework Cocoa -framework WebKit

echo "→ icon"
swift "$ROOT/macos/make-icon.swift" "$TMP/icon.png"
ICONSET="$TMP/AppIcon.iconset"
mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$TMP/icon.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$TMP/icon.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>com.iherk.spider-process</string>
  <key>CFBundleExecutable</key><string>SpiderProcess</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>SpiderProjectDir</key><string>$ROOT</string>
  <key>SpiderNodeBin</key><string>$NODE_BIN</string>
  <key>SpiderPort</key><string>$PORT</string>
</dict>
</plist>
PLIST

codesign --force --sign - "$APP" >/dev/null 2>&1 || true
echo "✓ $APP"

if [ "${1:-}" = "--install" ]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/$NAME.app"
  cp -R "$APP" "$HOME/Applications/"
  echo "✓ ติดตั้งที่ ~/Applications/$NAME.app"
fi
