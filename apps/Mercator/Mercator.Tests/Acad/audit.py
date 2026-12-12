"""Mercator's independent audit: readers that share no code with ours read the files our library wrote (D9; PRD §5.8).

Usage: python -I audit.py <s4-samples.zip> <dir> [--dwgread <path to LibreDWG's dwgread>]

<dir> holds <sample>.<target>.dxf and .dwg files, written as AcadRoundTripTests writes them (IndependentAuditTests
writes them there). ezdxf reads every sample of the zip for the entities per type it holds: in model space, the paper
space layouts and the blocks that are not anonymous (an anonymous block, such as a dimension's, is the writer's to
make).
- Each DXF: ezdxf's recover, which reads damaged files too, and its auditor's errors and fixes.
- Each DWG, with --dwgread: LibreDWG's dwgread, its exit code, its error bits and warnings, and the entities of its
  JSON dump. Without --dwgread the DWG files are left out.
A line per file. The exit code is 1 when a file has a finding that KNOWN does not name: an audit error or fix, a read
that fails, an error bit or a warning, or an entity lost or added.
"""
import collections
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile

import ezdxf
from ezdxf import recover

# The findings that are the reader's, not ours: (sample, extension) -> (the dwgread error bits allowed, why).
KNOWN = {
    ("underlay_pdf", "dwg"): (
        0x40,
        "LibreDWG 0.15 sets VALUEOUTOFBOUNDS, without a message, on a PDF underlay in every version: the bit goes "
        "when the entity is taken out, every field reads back as written and its CRC checks, and AutoCAD's own twins, "
        "which hold one, have the bit too",
    ),
}

# dwgread's names for the entity types where ezdxf's DXF name differs (and its own leading "_" before a digit).
DWG_NAMES = {"MINSERT": "INSERT", "TABLE": "ACAD_TABLE"}


def dxf_counts(doc):
    found = collections.Counter()
    for layout in doc.layouts:
        for entity in layout:
            found[entity.dxftype()] += 1
    for block in doc.blocks:
        if not block.name.startswith("*"):
            for entity in block:
                found[entity.dxftype()] += 1
    return found


def dwg_name(kind):
    kind = kind.lstrip("_")
    for family in ("POLYLINE", "DIMENSION"):
        if kind.startswith(family + "_"):
            return family
    return DWG_NAMES.get(kind, kind)


def dwg_counts(dump):
    """The same count from dwgread's JSON: entmode 2 is model space, 1 paper space, 0 an owner (a block, or a
    polyline's vertices and an insert's attributes, which are not counted)."""
    blocks = {o["handle"][-1]: o.get("name", "") for o in dump["OBJECTS"] if o.get("object") == "BLOCK_HEADER"}
    found = collections.Counter()
    for o in dump["OBJECTS"]:
        kind = o.get("entity")
        if kind is None or kind in ("BLOCK", "ENDBLK"):
            continue
        mode = o.get("entmode", 0)
        if mode == 0:
            name = blocks.get((o.get("ownerhandle") or [None])[-1])
            if name is None or (name.startswith("*") and not name.upper().startswith("*PAPER_SPACE")):
                continue
        found[dwg_name(kind)] += 1
    return found


def compare(original, found):
    missing = {t: n - found[t] for t, n in original.items() if found[t] < n}
    extra = {t: n - original[t] for t, n in found.items() if n > original[t]}
    text = ""
    if missing:
        text += f"; lost {missing}"
    if extra:
        text += f"; added {extra}"
    return text, bool(missing or extra)


def audit_dxf(path, original):
    doc, auditor = recover.readfile(path)
    status = f"errors {len(auditor.errors)}, fixes {len(auditor.fixes)}"
    text, differs = compare(original, dxf_counts(doc))
    status += text
    status += "".join(f"\n    {e.message}" for e in auditor.errors[:3])
    status += "".join(f"\n    fixed: {f.message}" for f in auditor.fixes[:3])
    return status, bool(auditor.errors or auditor.fixes or differs)


def audit_dwg(path, original, dwgread, allowed):
    # Two runs: with -O, the code dwgread reports is the dump writer's, not the read's (dwgread.c, 0.15).
    read = subprocess.run([dwgread, "-v2", path], capture_output=True, text=True, errors="replace", timeout=120)
    log = read.stdout + read.stderr
    result = re.findall(r"^(SUCCESS|ERROR) 0x([0-9a-fA-F]+)", log, re.MULTILINE)
    code = int(result[-1][1], 16) if result else -1
    warnings = [line for line in log.splitlines() if line.startswith(("Warning:", "ERROR:"))]
    status = f"dwgread exit {read.returncode}, 0x{code:x}" if code >= 0 else f"dwgread exit {read.returncode}"
    failed = read.returncode != 0 or code < 0 or (code & ~allowed) != 0 or bool(warnings)
    with tempfile.TemporaryDirectory() as temp:
        dump_path = os.path.join(temp, "dump.json")
        run = subprocess.run([dwgread, "-O", "JSON", "-o", dump_path, path],
                             capture_output=True, text=True, errors="replace", timeout=120)
        if os.path.exists(dump_path) and run.returncode == 0:
            with open(dump_path, "rb") as dump_file:
                dump = json.loads(dump_file.read().decode("utf-8", "replace"))
            text, differs = compare(original, dwg_counts(dump))
            status += text
            failed = failed or differs
        else:
            status += "; no dump"
            failed = True
    status += "".join(f"\n    {w}" for w in warnings[:3])
    return status, failed


def main(argv):
    dwgread = None
    if "--dwgread" in argv:
        at = argv.index("--dwgread")
        dwgread = argv[at + 1]
        del argv[at:at + 2]
    archive = zipfile.ZipFile(argv[1])
    originals = {}
    for name in archive.namelist():
        original, _ = recover.read(io.BytesIO(archive.read(name)))
        originals[name[:-4]] = dxf_counts(original)

    failed = False
    directory = argv[2]
    print(f"ezdxf {ezdxf.__version__}")
    if dwgread:
        version = subprocess.run([dwgread, "--version"], capture_output=True, text=True, timeout=30)
        print((version.stdout or version.stderr).splitlines()[0])
    for file in sorted(os.listdir(directory)):
        sample, _, rest = file.partition(".")
        target, _, extension = rest.rpartition(".")
        if sample not in originals or extension not in ("dxf", "dwg") or (extension == "dwg" and dwgread is None):
            continue
        allowed, reason = KNOWN.get((sample, extension), (0, None))
        path = os.path.join(directory, file)
        if extension == "dxf":
            status, bad = audit_dxf(path, originals[sample])
        else:
            status, bad = audit_dwg(path, originals[sample], dwgread, allowed)
        if reason:
            status += f" (known: {reason})"
        failed = failed or bad
        print(f"{file}: {status}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
