#!/bin/sh
# Downloads every archive pins.txt names into a cache folder (docs/mercator_pcb_PRD.md §5.4 L5). The Mercator image's packs
# stage runs it before it copies the builder, so Docker keeps the downloads while the pins hold.
#
# It checks nothing: a pin is the SHA-256 of the archive's content (every file's hash and path), which GitHub and GitLab keep
# when they zip a commit again, and the builder checks it (--offline) before it reads an archive. A wrong archive therefore
# fails the image's build, and changing the pin is what downloads it again.
#
# Usage: fetch.sh <pins.txt> <cache folder>
set -eu
pins="$1"
cache="$2"
mkdir -p "$cache"
grep -v '^#' "$pins" | while read -r source id version sha256 url home; do
  [ -n "$source" ] || continue
  file="$cache/$sha256.zip"
  [ -f "$file" ] && continue
  curl -fsSL --retry 3 -o "$file.part" "$url"
  mv "$file.part" "$file"
done
