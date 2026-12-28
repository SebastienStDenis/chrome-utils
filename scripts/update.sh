#!/bin/sh
# Puts the latest release in installed/, which is the folder that Chrome loads.
# Branches never touch it, and every worktree updates the one in the main checkout.
set -eu
repo=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
zip=https://github.com/SebastienStDenis/chrome-utils/releases/latest/download/sebastiens-chrome-utils.zip

tmp=$(mktemp -d "$repo/installed.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$zip" -o "$tmp/release.zip"
unzip -q "$tmp/release.zip" -d "$tmp/new"

# Swap the whole folder at once, so that Chrome never loads half an update.
if [ -d "$repo/installed" ]; then mv "$repo/installed" "$tmp/old"; fi
mv "$tmp/new" "$repo/installed"

version=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$repo/installed/manifest.json")
echo "Version $version is in $repo/installed"
