"""S6: reference values for BD72 / Lambert 72 -> ETRS89 / Lambert 2008 from PROJ with NGI's own grid.

Usage: python -I reference.py <out.json>

Writes the fixture `libs/mercator/core/src/fixtures/bd72-etrs89-grid.json`: the operation PROJ chose, its pipelines, and
for a 20 km lattice over Belgium (Lambert 72) the grid-based result and PROJ's seven-parameter (Helmert) result, as
[e72, n72, gridX, gridY, helmertX, helmertY]. PROJ fetches the grid from cdn.proj.org (network enabled below).
Needs pyproj (3.7.2 with PROJ 9.5.1 made the committed fixture).
"""
import datetime
import json
import os
import sys

import pyproj
from pyproj.transformer import TransformerGroup

pyproj.network.set_network_enabled(True)

GRID = "be_ign_bd72lb72_etrs89lb08"

group = TransformerGroup("EPSG:31370", "EPSG:3812", always_xy=True)
grid = next((t for t in group.transformers if GRID in t.definition), None)
helmert = next((t for t in group.transformers if "helmert" in t.definition and GRID not in t.definition), None)
if grid is None or helmert is None:
    print("grid or Helmert operation unavailable:", [str(op) for op in group.unavailable_operations], file=sys.stderr)
    sys.exit(2)

points = []
for e in range(30000, 300001, 20000):
    for n in range(20000, 250001, 20000):
        x, y = grid.transform(e, n)
        if x == float("inf") or y == float("inf"):
            continue  # outside the grid's extent
        hx, hy = helmert.transform(e, n)
        points.append([e, n, round(x, 4), round(y, 4), round(hx, 4), round(hy, 4)])

sizes = {}
for root, _dirs, names in os.walk(pyproj.datadir.get_user_data_dir()):
    for name in names:
        if name.startswith(GRID):
            sizes[name] = os.path.getsize(os.path.join(root, name))

out = {
    "source": f"PROJ {pyproj.proj_version_str} (pyproj {pyproj.__version__}) with NGI grid {GRID}.tif from cdn.proj.org, "
    f"{datetime.date.today().isoformat()}",
    "operation": grid.description,
    "gridPipeline": grid.definition,
    "helmertPipeline": helmert.definition,
    "points": points,
}
with open(sys.argv[1], "w", encoding="utf-8", newline="\n") as f:
    json.dump(out, f, indent=1)
    f.write("\n")
print(len(points), "points;", grid.description, sizes)
