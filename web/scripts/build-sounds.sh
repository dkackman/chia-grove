#!/usr/bin/env bash
# Rebuild web/public/sounds/ (sources and licences: its CREDITS.md):
#   nature  farm and grove, from the U.S. National Park Service Sound Gallery
#   scenes  gallery, mine, board and timelord, from CC0 recordings on Freesound
#           plus what compose-sounds.mjs composes
# Everything becomes small mono files: one-shots are trimmed,
# loudness-normalized and faded; loops get a crossfaded seam so they repeat
# without a click. Needs curl, ffmpeg and node.
# Usage: web/scripts/build-sounds.sh [nature|scenes]   (default: both)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=public/sounds
SRC=$(mktemp -d)
trap 'rm -rf "$SRC"' EXIT
mkdir -p "$OUT"

# Integrated loudness (LUFS) of a file after an optional filter chain.
lufs() {
  ffmpeg -hide_banner -i "$1" -af "${2:+$2,}ebur128=framelog=quiet" -f null - 2>&1 |
    awk '/^ +I:/ {print $2}' | tail -1
}
# Peak level (dB) of a file after a filter chain.
peak() {
  ffmpeg -hide_banner -i "$1" -af "$2,volumedetect" -f null - 2>&1 |
    awk '/max_volume/ {print $5}'
}
# Gain (dB) that brings a measured level to a target.
gain_to() { echo "$2 - ($1)" | bc -l; }

MONO="aformat=channel_layouts=mono"
ENC=(-ac 1 -ar 44100 -c:a libmp3lame -b:a 80k -map_metadata -1)

# oneshot <in> <name> [filters]: silence trimmed off both ends, to -20 LUFS
oneshot() {
  local cut g
  cut="${3:+$3,}$MONO,silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse"
  g=$(gain_to "$(lufs "$1" "$cut")" -20)
  ffmpeg -v error -y -i "$1" -af \
    "$cut,volume=${g}dB,alimiter=limit=0.7:level=disabled,afade=t=in:d=0.02,areverse,afade=t=in:d=0.15,areverse" \
    "${ENC[@]}" "$OUT/$2.mp3"
}

# hit <in> <name> <start> <end> [filters]: a knock too short for a loudness
# reading, so its peak goes to -6 dB; the attack is kept sharp
hit() {
  local cut g
  cut="${5:+$5,}$MONO,atrim=$3:$4,asetpts=PTS-STARTPTS"
  g=$(gain_to "$(peak "$1" "$cut")" -6)
  ffmpeg -v error -y -i "$1" -af \
    "$cut,volume=${g}dB,afade=t=in:d=0.002,areverse,afade=t=in:d=0.03,areverse" \
    "${ENC[@]}" "$OUT/$2.mp3"
}

# loop <in> <name> [filters]: to -24 LUFS. Of length T-X: its first X seconds
# are the clip's last X fading out over its first X fading in, so the end runs
# straight back into the start.
X=1.5
loop() {
  local cut t g
  ffmpeg -v error -y -i "$1" -af "${3:+$3,}$MONO" -c:a pcm_f32le "$SRC/loop.wav"
  cut="$SRC/loop.wav"
  t=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$cut")
  g=$(gain_to "$(lufs "$cut")" -24)
  ffmpeg -v error -y -i "$cut" -filter_complex \
    "[0:a]volume=${g}dB,alimiter=limit=0.7:level=disabled,asplit=3[a][b][c];
     [a]atrim=0:$X,asetpts=PTS-STARTPTS,afade=t=in:d=$X[head];
     [b]atrim=start=$(echo "$t - $X" | bc),asetpts=PTS-STARTPTS,afade=t=out:d=$X[tail];
     [c]atrim=$X:$(echo "$t - $X" | bc),asetpts=PTS-STARTPTS[mid];
     [head][tail]amix=inputs=2:normalize=0[seam];
     [seam][mid]concat=n=2:v=0:a=1[out]" \
    -map "[out]" "${ENC[@]}" "$OUT/$2.mp3"
}

nature() {
  local name page url
  local oneshots="american-robin white-crowned-sparrow hermit-thrush yellow-rumped-warbler killdeer nuthatch northern-flicker chickens bee grasshopper common-poorwill pigfrog spotted-owl thunder"
  local loops="crickets green-treefrog rain"
  for name in $oneshots $loops; do
    page=$(curl -fsSL -A "Mozilla/5.0" "https://www.nps.gov/subjects/sound/sounds-$name.htm")
    url=$(grep -oE 'https://www\.nps\.gov/nps-audiovideo/[^"]+\.mp3' <<<"$page" | head -1)
    curl -fsSL -A "Mozilla/5.0" "$url" -o "$SRC/$name.mp3"
  done
  for name in $oneshots; do
    # thunder: one 14 s roll, not the whole 46 s recording
    if [ "$name" = thunder ]; then oneshot "$SRC/$name.mp3" "$name" "atrim=0:14"
    else oneshot "$SRC/$name.mp3" "$name"; fi
  done
  for name in $loops; do loop "$SRC/$name.mp3" "$name-loop"; done
}

# freesound <name> <sound id> <user id>: the page's public preview MP3
freesound() {
  curl -fsSL -A "Mozilla/5.0" -o "$SRC/$1.mp3" \
    "https://cdn.freesound.org/previews/$(($2 / 1000))/$2_$3-hq.mp3"
}

span() { echo "atrim=$1:$2,asetpts=PTS-STARTPTS"; }

scenes() {
  local n pid pids=()
  while read -r n; do
    # shellcheck disable=SC2086 # three words: name, sound id, user id
    freesound $n & pids+=($!)
  done <<END
    flap 261244 2736862
    station 498234 2149775
    party 675041 2524442
    dinner 72848 849692
    clink 771254 3316599
    toast 458408 9159316
    ice 563285 12265588
    pour 757258 10938187
    cork 392624 5440319
    pick 855629 5287430
    drip 177031 2484711
    D3 448608 9311684
    E3 448614 9311684
    D4 448609 9311684
    E4 448613 9311684
    D5 448619 9311684
    E5 448612 9311684
END
  for pid in "${pids[@]}"; do wait "$pid"; done

  # board: single flaps and whole riffles, cut free of the hall's rumble
  local dry="highpass=f=350,highpass=f=350"
  hit "$SRC/flap.mp3" flap-1 9.63 9.73 "$dry"
  hit "$SRC/flap.mp3" flap-2 9.73 9.925 "$dry"
  hit "$SRC/flap.mp3" flap-3 9.925 10.32 "$dry"
  hit "$SRC/flap.mp3" flap-4 10.32 10.705 "$dry"
  hit "$SRC/flap.mp3" flap-riffle-1 15.6 17.4 "$dry"
  hit "$SRC/flap.mp3" flap-riffle-2 9.63 11.05 "$dry"
  loop "$SRC/station.mp3" station-loop "$(span 30 80)"

  # gallery: two crowds, muffled as through a doorway, and the drinks
  loop "$SRC/party.mp3" party-loop "highpass=f=90,lowpass=f=900,lowpass=f=1800"
  loop "$SRC/dinner.mp3" dinner-loop "$(span 1 36),highpass=f=90,lowpass=f=900,lowpass=f=1800"
  oneshot "$SRC/clink.mp3" glass-clink "$(span 0.6 2.6),highpass=f=250"
  oneshot "$SRC/toast.mp3" glass-toast "$(span 0 1.5)"
  dry="highpass=f=400,highpass=f=400"
  oneshot "$SRC/ice.mp3" ice-1 "$dry,$(span 3.2 4.7)"
  oneshot "$SRC/ice.mp3" ice-2 "$dry,$(span 5.1 6.15)"
  oneshot "$SRC/ice.mp3" ice-3 "$dry,$(span 6.2 7.6)"
  oneshot "$SRC/pour.mp3" wine-pour "highpass=f=200,$(span 3.6 8.7)"
  hit "$SRC/cork.mp3" cork 0.1 0.66 "highpass=f=80"

  # mine: a pick on rock, cave drips, and the composed piano
  hit "$SRC/pick.mp3" pick-1 0.42 1.0 "highpass=f=200"
  hit "$SRC/pick.mp3" pick-2 8.3 8.9 "highpass=f=200"
  hit "$SRC/pick.mp3" pick-3 26.36 26.95 "highpass=f=200"
  hit "$SRC/pick.mp3" stone 15.32 16.2 "highpass=f=80"
  hit "$SRC/drip.mp3" drip-1 2.88 3.7 "highpass=f=250"
  hit "$SRC/drip.mp3" drip-2 12.0 12.82 "highpass=f=250"
  hit "$SRC/drip.mp3" drip-3 27.3 28.12 "highpass=f=250"

  for n in D3 E3 D4 E4 D5 E5; do
    # felt over the strings: the hammer's brightness taken off
    ffmpeg -v error -y -i "$SRC/$n.mp3" -af "$MONO,lowpass=f=1400,lowpass=f=3500" \
      -ar 44100 -f f32le "$SRC/note-$n.f32"
  done
  mkdir "$SRC/composed"
  node scripts/compose-sounds.mjs "$SRC" "$SRC/composed"
  for n in "$SRC"/composed/*.f32; do
    ffmpeg -v error -y -f f32le -ar 44100 -ac 1 -i "$n" -af volume=-12dB -c:a pcm_f32le "${n%.f32}.wav"
  done
  for n in piano-1 piano-2 piano-3 piano-4 piano-5 piano-mint \
    space-chime-1 space-chime-2 space-chime-3 space-chime-4 space-swell; do
    oneshot "$SRC/composed/$n.wav" "$n"
  done
  # these begin and end in silence, so no crossfade: only their level
  for n in space-low-loop space-high-loop; do
    ffmpeg -v error -y -i "$SRC/composed/$n.wav" -af \
      "volume=$(gain_to "$(lufs "$SRC/composed/$n.wav")" -24)dB,alimiter=limit=0.7:level=disabled" \
      "${ENC[@]}" "$OUT/$n.mp3"
  done
}

case "${1:-both}" in
  nature) nature ;;
  scenes) scenes ;;
  both) nature; scenes ;;
  *) echo "usage: $0 [nature|scenes]" >&2; exit 2 ;;
esac
ls -l "$OUT"
