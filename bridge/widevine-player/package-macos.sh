#!/bin/bash
set -euo pipefail

if [[ $# != 8 ]]; then
  printf '%s\n' 'Usage: package-macos.sh base.app intel-bin arm-bin intel-Electron.app arm-Electron.app licenses-dir output-dir version' >&2
  exit 2
fi

base=$1
intel_binary=$2
arm_binary=$3
intel_runtime=$4
arm_runtime=$5
licenses=$6
output=$7
version=$8
player_source=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$output"
image_root=$(mktemp -d "$output/dmg-root.XXXXXX")
trap 'rm -rf "$image_root"' EXIT
bundle="$image_root/SpanDock.app"
ditto "$base" "$bundle"
contents="$bundle/Contents"
native="$contents/MacOS/dualdock"
rm "$native"
lipo -create "$intel_binary" "$arm_binary" -output "$native"
chmod 755 "$native"
lipo "$native" -verify_arch x86_64 arm64
plutil -replace CFBundleShortVersionString -string "$version" "$contents/Info.plist"
plutil -replace CFBundleVersion -string "$version" "$contents/Info.plist"

media="$contents/Helpers/SpanDock-Widevine"
assets="$contents/Resources/SpanDock-Widevine"
mkdir -p "$media/x86_64" "$media/aarch64" "$assets/player" "$assets/licenses"
ditto "$intel_runtime" "$media/x86_64/Electron.app"
ditto "$arm_runtime" "$media/aarch64/Electron.app"
cp "$player_source/main.cjs" "$player_source/window-bounds.cjs" "$player_source/services.cjs" "$player_source/package.json" "$assets/player/"
cp "$player_source/../../src/video-web-reader.js" "$assets/player/"
cp "$licenses/LICENSE" "$licenses/LICENSES.chromium.html" "$assets/licenses/"
ln -s ../../Resources/SpanDock-Widevine/player "$media/player"
for arch in x86_64 aarch64; do
  runtime="$media/$arch/Electron.app"
  codesign --force --deep --sign - "$runtime"
  codesign --verify --deep --strict "$runtime"
done
codesign --force --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
staged="$output/SpanDock.app"
test ! -e "$staged"
ditto "$bundle" "$staged"

ln -s /Applications "$image_root/Applications"
disk="$output/SpanDock_${version}_macOS-universal-preview.dmg"
hdiutil create -srcfolder "$image_root" -volname SpanDock -format UDZO "$disk"
hdiutil verify "$disk"
