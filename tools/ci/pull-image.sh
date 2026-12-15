#!/usr/bin/env bash
# Puts a container image on the runner, with a time limit on the download and more than one try.
#
#   bash tools/ci/pull-image.sh <image> [archive]
#
# With an archive (.github/actions/cached-image): the image is loaded from that file when it is there, and written to it
# after a download, for the next run's cache.
#
# Why: `docker run` has no limit on its download. On 2026-12-14 Microsoft's registry (mcr.microsoft.com) stalled on single
# runners, in five jobs: SQL Server's image, which takes 9-18 s, held jobs until their 25-minute limit. Starting again helps
# often (Azurite's image: 90 s of nothing, then 13 s), but not always: three tries of 90, 150 and 240 s all stalled, and the
# release of #846 waited for a second run. Hence more and shorter tries, and the cache, which goes round the registry.
set -euo pipefail

image="${1:?usage: pull-image.sh <image> [archive]}"
archive="${2:-}"

if [ -n "$archive" ] && [ -s "$archive" ]; then
  if zstd -dc "$archive" | docker load; then
    exit 0
  fi
  echo "::warning::The cached copy of $image could not be loaded, so it is downloaded."
fi

for limit in ${PULL_IMAGE_LIMITS:-45 60 90 120 150}; do
  # Not --quiet: its lines say which layer stalled.
  if timeout --kill-after=10 "$limit" docker pull "$image"; then
    if [ -n "$archive" ]; then
      mkdir -p "$(dirname "$archive")"
      # A copy that can't be written costs the next run a download, not this run its tests.
      docker save "$image" | zstd -T0 -q -f -o "$archive" || { rm -f "$archive"; echo "::warning::$image could not be kept for the cache."; }
    fi
    exit 0
  fi
  echo "::warning::Downloading $image failed or took more than $limit s."
done

echo "::error::$image could not be downloaded."
exit 1
