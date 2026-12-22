#!/bin/bash
# Run the reels bot in the background on your Mac: starts at login, restarts if it
# crashes, and keeps the Mac awake while plugged in.
#   bash scripts/autostart.sh install | uninstall | status | logs
set -e
LABEL="com.puranadhikari.reels-bot"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$DIR/output/bot.log"

case "${1:-install}" in
  install)
    NODE="$(command -v node)"
    [ -z "$NODE" ] && { echo "node not found. Install Node.js first."; exit 1; }
    [ -f "$DIR/.env" ] || { echo "Missing $DIR/.env"; exit 1; }
    mkdir -p "$DIR/output" "$HOME/Library/LaunchAgents"
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string><string>-is</string>
    <string>$NODE</string><string>$DIR/src/bot.js</string>
  </array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$NODE"):$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PL
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "Installed. The bot now runs in the background and starts at every login."
    echo "Logs: $LOG"
    ;;
  uninstall)
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Removed. The bot no longer runs in the background."
    ;;
  restart)
    launchctl kickstart -k "gui/$(id -u)/$LABEL" && echo "Restarted."
    ;;
  status)
    launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E "state =|pid =|last exit" || echo "Not installed."
    ;;
  logs)
    tail -n 50 -f "$LOG"
    ;;
  *) echo "Usage: bash scripts/autostart.sh install|uninstall|restart|status|logs"; exit 1;;
esac
