#!/bin/sh
# abc2midi is GPL: an external referee for measure.cjs, built outside the repo and never linked or shipped.
# Usage (Linux or WSL): sh build-abc2midi.sh <unzipped github.com/sshlien/abcmidi> <output binary>
set -e
cd "$1"
gcc -O1 -w -DANSILIBS -o "$2" parseabc.c store.c genmidi.c midifile.c queues.c parser2.c stresspat.c music_utils.c -lm
