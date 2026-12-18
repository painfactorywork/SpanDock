#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
export MACOSX_DEPLOYMENT_TARGET=13.0
target=x86_64-apple-darwin
version=0.31.2
name=SpanDock_0.31.2_macOS_Intel_preview1
mkdir -p dist
tmp=$(mktemp -d)
trap 'if mount | grep -Fq " on $tmp/mount "; then hdiutil detach "$tmp/mount" || true; fi' EXIT
# Use only the published runtime, bundle metadata and icon from the pinned Intel release.
base="$tmp/base.dmg"
if [[ -n "${SPANDOCK_BASE_DMG:-}" ]]; then
  cp "$SPANDOCK_BASE_DMG" "$base"
else
  curl --fail --location --retry 3 --proto '=https' 'https://github.com/painfactorywork/SpanDock/releases/download/v0.31.1/SpanDock_0.31.1_macOS_x64.dmg' -o "$base"
fi
echo "117a9a9edfbe9cb4c00b29284127e79a6141e109951bdd345bae7e6ec24c0a95  $base" | shasum -a 256 -c -
mkdir "$tmp/mount" "$tmp/image"
hdiutil attach -readonly -nobrowse -mountpoint "$tmp/mount" "$base"
bundle="$tmp/image/SpanDock.app"
ditto "$tmp/mount/SpanDock.app" "$bundle"
hdiutil detach "$tmp/mount"
contents="$bundle/Contents"
cargo build --manifest-path src-tauri/Cargo.toml --target "$target" --release --locked --features custom-protocol
bin="src-tauri/target/$target/release/dualdock"
lipo "$bin" -verify_arch x86_64
install -m 755 "$bin" "$contents/MacOS/dualdock"
plutil -replace CFBundleShortVersionString -string "$version" "$contents/Info.plist"
plutil -replace CFBundleVersion -string "$version" "$contents/Info.plist"
player="$contents/Resources/SpanDock-Widevine/player"
cp bridge/widevine-player/{*.cjs,*.html,owners.rb,package.json} src/video-web-reader.js "$player/"
test -x "$contents/Helpers/SpanDock-Widevine/x86_64/Electron.app/Contents/MacOS/Electron"
cmp "$contents/Helpers/SpanDock-Widevine/player/art.cjs" bridge/widevine-player/art.cjs
cp LICENSE THIRD_PARTY_NOTICES.md "$contents/Resources/"
codesign -f -s - "$bundle"
codesign --verify --deep --verbose "$bundle"
ln -s /Applications "$tmp/image/Applications"
hdiutil create -ov -format UDZO -volname "SpanDock $version" -srcfolder "$tmp/image" "dist/$name.dmg"
hdiutil verify "dist/$name.dmg"
bash macos/archive.sh
cp macos/NOTES.md dist/
(cd dist && shasum -a 256 "$name.dmg" SpanDock-source-0.31.2-macOS.zip > SHA256SUMS.txt)
