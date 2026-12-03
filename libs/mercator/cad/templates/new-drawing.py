"""Writes the template a new drawing starts from: new-drawing.dxf, beside this script.

Mercator's build copies it to /templates/new-drawing.dxf (the ClientApp's project.json assets).

A drawing made with New has no content. The viewer imports this file into it before it opens it, through the same
import as Upload. Our library makes no default document of its own, so the template brings the standard tables and
objects:
- layer 0;
- the ByLayer, ByBlock and Continuous linetypes;
- the Standard text and dimension styles;
- the *Active viewport;
- the Model and Layout1 layouts;
- the root dictionary.
The model is in metres (D10).

Run by hand when the template should change, and commit its output, as tools/gs1/generate-ai-table.mjs is run:
    python -m venv .venv && .venv/Scripts/pip install ezdxf==1.4.3
    .venv/Scripts/python libs/mercator/cad/templates/new-drawing.py
ezdxf 1.4.3 is the version spikes/s4 generated the conformance samples with (docs/mercator_PRD.md, S4); our reader is
tested against its output.
"""

from pathlib import Path

import ezdxf
from ezdxf import units

target = Path(__file__).resolve().parent / "new-drawing.dxf"

doc = ezdxf.new("R2018", setup=False)
doc.units = units.M
doc.header["$MEASUREMENT"] = 1  # metric
doc.header["$LUNITS"] = 2  # decimal
doc.header["$LUPREC"] = 4  # 0.1 mm

auditor = doc.audit()
if auditor.has_errors:
    raise SystemExit(f"ezdxf's audit found errors: {[e.message for e in auditor.errors]}")

target.parent.mkdir(parents=True, exist_ok=True)
doc.saveas(target)
print(f"{target} ({target.stat().st_size} bytes)")
