"""S4: audits the DXF files ACadSharp wrote, with ezdxf (independent of ACadSharp).

Usage: python -I audit.py <s4-samples.zip> <MERCATOR_S4_OUT dir>

For every <sample>.<target>.dxf that AcadRoundTripTests wrote: ezdxf's recover (which reads damaged files too), its
auditor's errors and fixes, and the entities per type in model space, paper space and blocks against the original
sample. A line per file; exit code 1 when a file has audit errors or lost entities.
"""
import collections
import io
import os
import sys
import zipfile

import ezdxf
from ezdxf import recover


def counts(doc):
    found = collections.Counter()
    for layout in doc.layouts:
        for entity in layout:
            found[entity.dxftype()] += 1
    for block in doc.blocks:
        if not block.name.startswith("*"):
            for entity in block:
                found[entity.dxftype()] += 1
    return found


archive = zipfile.ZipFile(sys.argv[1])
originals = {}
for name in archive.namelist():
    original, _ = recover.read(io.BytesIO(archive.read(name)))
    originals[name[:-4]] = counts(original)

failed = False
directory = sys.argv[2]
for file in sorted(os.listdir(directory)):
    if not file.endswith(".dxf"):
        continue
    sample = file.split(".")[0]
    doc, auditor = recover.readfile(os.path.join(directory, file))
    found = counts(doc)
    missing = {t: n - found[t] for t, n in originals[sample].items() if found[t] < n}
    extra = {t: n - originals[sample][t] for t, n in found.items() if n > originals[sample][t]}
    status = f"errors {len(auditor.errors)}, fixes {len(auditor.fixes)}"
    if missing:
        status += f"; lost {missing}"
    if extra:
        status += f"; added {extra}"
    if auditor.errors or missing:
        failed = True
        status += "".join(f"\n    {e.message}" for e in auditor.errors[:3])
    print(f"{file}: {status}")
sys.exit(1 if failed else 0)
