#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
FFMPEG_BIN=${FFMPEG_BIN:-/opt/homebrew/bin/ffmpeg}
MAX_BYTES=3670016

# encode_demo <name> <trim_seconds> — trim is per-recording (e.g. Zaridasu opens
# with a ~3s splash screen that must not become the poster frame).
encode_demo() {
  name=$1
  TRIM_SECONDS=${2:-0.5}
  input="$SCRIPT_DIR/raw/$name.webm"
  output="$PROJECT_DIR/assets/works/$name-demo.mp4"
  poster="$PROJECT_DIR/assets/works/$name-demo-poster.webp"
  crf=27

  if [ ! -f "$input" ]; then
    echo "Missing recording: $input" >&2
    return 1
  fi

  while :; do
    "$FFMPEG_BIN" -y -ss "$TRIM_SECONDS" -i "$input" \
      -vf "scale=1200:750:flags=lanczos,fps=24" \
      -c:v libx264 -crf "$crf" -preset slow -pix_fmt yuv420p \
      -movflags +faststart -an "$output"

    bytes=$(wc -c < "$output" | tr -d ' ')
    if [ "$bytes" -le "$MAX_BYTES" ]; then
      break
    fi

    crf=$((crf + 2))
    echo "$name-demo.mp4 exceeds 3.5MB; retrying with CRF $crf" >&2
  done

  "$FFMPEG_BIN" -y -i "$output" -vf "select=eq(n\,0)" \
    -frames:v 1 -c:v libwebp -quality 82 "$poster"
}

# 引数で対象を絞れる（例: `sh encode-demos.sh shufuto`）。無指定なら両方。
# shufuto はローカル環境＋ダミーデータの録画（record-demos.mjs の前提コメント参照）。
targets="${*:-zaridasu shufuto}"
for t in $targets; do
  case "$t" in
    zaridasu) encode_demo zaridasu "${ZARIDASU_TRIM:-3.0}" ;;
    shufuto)  encode_demo shufuto "${SHUFUTO_TRIM:-3.2}" ;;
    *) echo "unknown target: $t" >&2; exit 1 ;;
  esac
done
