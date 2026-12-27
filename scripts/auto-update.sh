#!/bin/sh
# Runs `git pull` hourly with a macOS LaunchAgent.
set -eu
[ "$(uname)" = Darwin ] || { echo "macOS only. On Linux, run 'make update' from cron."; exit 1; }

label=com.sebastiens-chrome-utils.update
plist="$HOME/Library/LaunchAgents/$label.plist"
repo=$(cd "$(dirname "$0")/.." && pwd)

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
if [ "${1:-}" = off ]; then
  rm -f "$plist"
  echo "Automatic updates are off."
  exit
fi

mkdir -p "$(dirname "$plist")"
cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/usr/bin/git</string><string>-C</string><string>$repo</string><string>pull</string><string>--ff-only</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardErrorPath</key><string>/tmp/$label.log</string>
</dict>
</plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Pulling every hour. Errors go to /tmp/$label.log"
