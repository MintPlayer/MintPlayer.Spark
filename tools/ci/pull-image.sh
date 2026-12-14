#!/usr/bin/env bash
# Downloads a container image with a time limit, and starts again when it stalls.
#
#   bash tools/ci/pull-image.sh <image>
#
# Why: `docker run` has no limit on its download. On 2026-12-14 the SQL Server image, which takes 9-18 s, stopped halfway
# in two runs and held their jobs until the 25-minute limit. One of them was a release run, which then published nothing.
# The limits grow, so a network that is only slow still gets there. Together they leave the job time for its tests.
set -euo pipefail

image="${1:?usage: pull-image.sh <image>}"

for limit in ${PULL_IMAGE_LIMITS:-90 150 240}; do
  if timeout --kill-after=10 "$limit" docker pull --quiet "$image"; then
    exit 0
  fi
  echo "::warning::Downloading $image failed or took more than $limit s."
done

echo "::error::$image could not be downloaded."
exit 1
