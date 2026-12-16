#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

VERSION="${1:-1.0.0}"
APP_NAME="GrantRadar"
DMG_NAME="${APP_NAME}-${VERSION}.dmg"
LATEST_DMG="${APP_NAME}.dmg"
STAGING=".dmg-staging"

echo "==> Building ${APP_NAME}.app (v${VERSION})..."
bash build.sh

echo "==> Staging DMG contents..."
rm -rf "$STAGING" "$DMG_NAME" "$LATEST_DMG"
mkdir -p "$STAGING"
cp -R "${APP_NAME}.app" "$STAGING/"
ln -s /Applications "$STAGING/Applications"

echo "==> Creating ${LATEST_DMG}..."
hdiutil create \
  -volname "Grant Radar" \
  -srcfolder "$STAGING" \
  -ov \
  -format UDZO \
  "$LATEST_DMG"

cp "$LATEST_DMG" "$DMG_NAME"
rm -rf "$STAGING"

echo ""
echo "Done: macos/${LATEST_DMG} (and macos/${DMG_NAME})"
