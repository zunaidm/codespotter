#!/bin/sh
# Builds dist/codespotter-<version>.zip for the Chrome Web Store (manifest.json at the zip root).
set -e
cd "$(dirname "$0")/.."
VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' manifest.json | head -1)
mkdir -p dist
OUT="dist/codespotter-$VERSION.zip"
rm -f "$OUT"
zip -r -X "$OUT" manifest.json background.js icons src -x '*.DS_Store' >/dev/null
echo "Created $OUT"
