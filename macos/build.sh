#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="GrantRadar"
BUNDLE_ID="com.muntasirmasum.grantradar"
MIN_OS="13.0"
VERSION="1.0.0"

echo "==> Building $APP_NAME (release)..."
swift build -c release

BINARY=".build/release/$APP_NAME"
APP_BUNDLE="$APP_NAME.app"

echo "==> Generating app icon..."
swiftc -framework AppKit make_icon.swift -o .make_icon
./.make_icon
rm -f .make_icon
iconutil -c icns AppIcon.iconset -o AppIcon.icns
rm -rf AppIcon.iconset

echo "==> Assembling $APP_BUNDLE..."
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources"

cp "$BINARY" "$APP_BUNDLE/Contents/MacOS/$APP_NAME"
cp AppIcon.icns "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
rm -f AppIcon.icns

cat > "$APP_BUNDLE/Contents/Info.plist" << PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleExecutable</key>
    <string>${APP_NAME}</string>
    <key>CFBundleIdentifier</key>
    <string>${BUNDLE_ID}</string>
    <key>CFBundleName</key>
    <string>${APP_NAME}</string>
    <key>CFBundleDisplayName</key>
    <string>Grant Radar</string>
    <key>CFBundleVersion</key>
    <string>${VERSION}</string>
    <key>CFBundleShortVersionString</key>
    <string>${VERSION}</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleSignature</key>
    <string>????</string>
    <key>LSMinimumSystemVersion</key>
    <string>${MIN_OS}</string>
    <key>LSUIElement</key>
    <true/>
    <key>NSPrincipalClass</key>
    <string>NSApplication</string>
    <key>NSSupportsAutomaticTermination</key>
    <false/>
    <key>NSSupportsSuddenTermination</key>
    <false/>
    <key>NSUserNotificationAlertStyle</key>
    <string>banner</string>
</dict>
</plist>
PLIST

echo "==> Signing $APP_BUNDLE..."
codesign --force --deep --sign - "$APP_BUNDLE"

echo ""
echo "Done: macos/$APP_BUNDLE"
echo "Run:     open macos/$APP_BUNDLE"
echo "Install: cp -r macos/$APP_BUNDLE /Applications/"
