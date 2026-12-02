#!/usr/bin/env bash
# Builds LibreDWG's dwgread into <prefix>/bin, for Mercator's independent DWG audit (docs/mercator_PRD.md D9;
# apps/Mercator/Mercator.Tests/Acad/IndependentAuditTests.cs). LibreDWG is GPL-3.0: a test tool CI runs as a separate
# program, never linked into or shipped with anything here.
#
# The release is pinned by its SHA-256, and built static (--disable-shared), so the one binary is all CI caches.
# GNU publishes source only, and no Debian, Ubuntu, Fedora or Alpine release packages it (checked 2026-12-02).
# Only the library and dwgread, read-only: the full default build took 15 min on 8 cores, this one 292 s on 4 (-O2, once
# per cache key). dwgread then reads one of the audit's files in under 10 ms.
# Usage: build-libredwg.sh <prefix>
set -euo pipefail

version=0.15
sha256=0be320387464f1ef272cd0fdfe89ef3cebe2f9e01de53371a98e4baf6e7784ac
prefix="$1"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 "https://ftp.gnu.org/gnu/libredwg/libredwg-$version.tar.xz" -o "$work/libredwg.tar.xz"
echo "$sha256  $work/libredwg.tar.xz" | sha256sum -c --quiet -
tar xJf "$work/libredwg.tar.xz" -C "$work"
cd "$work/libredwg-$version"
# The logs stay out of the job's output unless a step fails.
./configure --prefix="$prefix" --disable-shared --disable-write --disable-bindings --disable-python --disable-docs \
  CFLAGS="-O2 -g0" > "$work/configure.log" 2>&1 || { tail -40 "$work/configure.log"; exit 1; }
make -j"$(nproc)" -C src > "$work/make-src.log" 2>&1 || { tail -40 "$work/make-src.log"; exit 1; }
make -j"$(nproc)" -C programs dwgread > "$work/make-programs.log" 2>&1 || { tail -40 "$work/make-programs.log"; exit 1; }
mkdir -p "$prefix/bin"
cp programs/dwgread "$prefix/bin/dwgread"
"$prefix/bin/dwgread" --version | head -1
