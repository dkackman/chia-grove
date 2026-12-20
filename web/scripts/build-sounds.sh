#!/usr/bin/env bash
# Rebuild web/public/sounds/ from the U.S. National Park Service Sound Gallery
# (https://www.nps.gov/subjects/sound/gallery.htm, public domain). Downloads
# each page's MP3, then makes small mono files: one-shots are trimmed,
# loudness-normalized and faded; loops get a crossfaded seam so they repeat
# without a click. Needs curl and ffmpeg. Usage: web/scripts/build-sounds.sh
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=public/sounds
SRC=$(mktemp -d)
trap 'rm -rf "$SRC"' EXIT
mkdir -p "$OUT"

ONESHOTS="american-robin white-crowned-sparrow hermit-thrush yellow-rumped-warbler killdeer nuthatch northern-flicker chickens bee grasshopper common-poorwill pigfrog spotted-owl thunder"
LOOPS="crickets green-treefrog rain"

fetch() {
  local page url
  page=$(curl -fsSL -A "Mozilla/5.0" "https://www.nps.gov/subjects/sound/sounds-$1.htm")
  url=$(grep -oE 'https://www\.nps\.gov/nps-audiovideo/[^"]+\.mp3' <<<"$page" | head -1)
  curl -fsSL -A "Mozilla/5.0" "$url" -o "$SRC/$1.mp3"
}

for name in $ONESHOTS $LOOPS; do fetch "$name"; done

# Integrated loudness (LUFS) of a file after an optional filter chain.
lufs() {
  ffmpeg -hide_banner -i "$1" -af "${2:+$2,}ebur128=framelog=quiet" -f null - 2>&1 |
    awk '/^ +I:/ {print $2}' | tail -1
}
# Gain (dB) that brings a measured loudness to a target.
gain_to() { echo "$2 - ($1)" | bc -l; }

ENC=(-ac 1 -ar 44100 -c:a libmp3lame -b:a 80k -map_metadata -1)

for name in $ONESHOTS; do
  # thunder: one 14 s roll, not the whole 46 s recording
  TRIM=""; [ "$name" = thunder ] && TRIM="atrim=0:14,"
  CUT="${TRIM}aformat=channel_layouts=mono,silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse"
  G=$(gain_to "$(lufs "$SRC/$name.mp3" "$CUT")" -20)
  ffmpeg -v error -y -i "$SRC/$name.mp3" -af \
    "$CUT,volume=${G}dB,alimiter=limit=0.7:level=disabled,afade=t=in:d=0.02,areverse,afade=t=in:d=0.15,areverse" \
    "${ENC[@]}" "$OUT/$name.mp3"
done

# A loop of length T-X: its first X seconds are the clip's last X fading out
# over its first X fading in, so the end runs straight back into the start.
X=1.5
for name in $LOOPS; do
  T=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$SRC/$name.mp3")
  G=$(gain_to "$(lufs "$SRC/$name.mp3" "aformat=channel_layouts=mono")" -24)
  ffmpeg -v error -y -i "$SRC/$name.mp3" -filter_complex \
    "[0:a]aformat=channel_layouts=mono,volume=${G}dB,alimiter=limit=0.7:level=disabled,asplit=3[a][b][c];
     [a]atrim=0:$X,asetpts=PTS-STARTPTS,afade=t=in:d=$X[head];
     [b]atrim=start=$(echo "$T - $X" | bc),asetpts=PTS-STARTPTS,afade=t=out:d=$X[tail];
     [c]atrim=$X:$(echo "$T - $X" | bc),asetpts=PTS-STARTPTS[mid];
     [head][tail]amix=inputs=2:normalize=0[seam];
     [seam][mid]concat=n=2:v=0:a=1[out]" \
    -map "[out]" "${ENC[@]}" "$OUT/$name-loop.mp3"
done
ls -l "$OUT"
