#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
work=$(mktemp -d)
folder=SpanDock-source-0.31.2-macOS
mkdir "$work/$folder"
for f in src src-tauri tests bridge vendor macos .github/workflows/macos-release.yml .gitignore BUILD-macOS.md LICENSE README.md THIRD_PARTY_NOTICES.md migration-layout.json; do
  rsync -aR --exclude '._*' --exclude '.DS_Store' --exclude 'target*' --exclude 'gen/' --exclude 'DockRuntime/' --exclude '*.sig' --exclude '*.key' --exclude '.env' --exclude 'windows-x64/' "$f" "$work/$folder/"
done
out=$PWD/dist
(cd "$work" && zip -Xqr "$out/$folder.zip.new.zip" "$folder")
mv "$out/$folder.zip.new.zip" "$out/$folder.zip"
unzip -tq "$out/$folder.zip"
