#!/usr/bin/env bash
# Place future BGM files here and run: bash scripts/prepare-bgm.sh
# Expected: public/audio/normal.mp3 and public/audio/fever.mp3, then update tracks.json.
set -euo pipefail
DIR="public/audio"
if [ -f "$DIR/normal.mp3" ] && [ -f "$DIR/fever.mp3" ]; then
  cat > "$DIR/tracks.json" << 'JSON'
{ "normal": "./normal.mp3", "fever": "./fever.mp3" }
JSON
  echo "BGM wired: normal.mp3 + fever.mp3"
else
  echo "Using built-in WebAudio BGM (no external files). Add $DIR/normal.mp3 and $DIR/fever.mp3 to override."
fi
