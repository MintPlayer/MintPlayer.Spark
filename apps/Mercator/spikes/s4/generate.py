"""S4: one DXF per entity type, table and object of the DXF Reference, written by ezdxf (MIT), independently of ACadSharp.

Usage: python -I generate.py <out.zip> [R2018]

Every sample lies at Lambert 72 magnitudes (around x = 152,000 m, y = 168,000 m), in metres, and carries the things a
survey drawing does: layers with colours and linetypes, true colour, lineweight, transparency, xdata and an extension
dictionary. The samples go into one zip (DXF is text and deflates tenfold): the committed one is
libs/mercator/cad/conformance/s4-samples.zip, which AcadRoundTripTests and the TypeScript conformance test read. Rebuild
it with this script, never by hand. ODA File Converter turns the samples into DWG R2000-2018 for the DWG audit (README, an owner step).
Needs ezdxf (1.4.3 made the committed samples).
"""
import math
import os
import shutil
import sys
import tempfile
import zipfile

import ezdxf
from ezdxf import colors
from ezdxf.enums import TextEntityAlignment
from ezdxf.math import Vec2
from ezdxf.render import mleader

OUT = sys.argv[1]
VERSION = sys.argv[2] if len(sys.argv) > 2 else "R2018"
E, N = 152000.0, 168000.0
APP = "MERCATOR"
SAMPLES = {}


def sample(name):
    def register(build):
        SAMPLES[name] = build
        return build

    return register


def p(dx, dy, dz=None):
    return (E + dx, N + dy) if dz is None else (E + dx, N + dy, dz)


def new(setup):
    """A drawing with only the resources its sample needs (setup=True alone triples a file's size)."""
    doc = ezdxf.new(VERSION, setup=setup, units=6)  # 6 = metres
    doc.appids.add(APP)
    doc.layers.add("SURVEY", color=3, linetype="CONTINUOUS", lineweight=25)
    return doc, doc.modelspace()


def tag(entity, text="punt 1001"):
    """What every survey entity may carry: xdata, and an extension dictionary with an xrecord."""
    entity.set_xdata(APP, [(1000, text), (1040, 12.5), (1070, 3)])
    xrecord = entity.new_extension_dict().add_xrecord("MERCATOR_DATA")
    xrecord.extend([(1, "code"), (40, 1.25), (90, 7)])
    return entity


ATTRIBS = {"layer": "SURVEY"}


@sample("line")
def _(doc, msp):
    tag(msp.add_line(p(0, 0), p(10, 5), dxfattribs=ATTRIBS))
    msp.add_line(p(0, 10), p(10, 15), dxfattribs={"layer": "SURVEY", "true_color": colors.rgb2int((10, 120, 200)), "lineweight": 35})
    line = msp.add_line(p(0, 20), p(10, 25), dxfattribs={"layer": "SURVEY", "color": 1})
    line.transparency = 0.5


@sample("point")
def _(doc, msp):
    doc.header["$PDMODE"] = 35
    doc.header["$PDSIZE"] = 0.5
    for i in range(3):
        tag(msp.add_point(p(i * 2, 0, 12.5 + i), dxfattribs=ATTRIBS), f"punt {1001 + i}")


@sample("circle")
def _(doc, msp):
    tag(msp.add_circle(p(0, 0), 2.5, dxfattribs=ATTRIBS))


@sample("arc")
def _(doc, msp):
    tag(msp.add_arc(p(0, 0), 5, 30, 160, dxfattribs=ATTRIBS))
    msp.add_arc(p(20, 0), 1e4, 0, 0.05, dxfattribs=ATTRIBS)  # a long, flat arc, as a road's centreline


@sample("ellipse")
def _(doc, msp):
    tag(msp.add_ellipse(p(0, 0), major_axis=(5, 2, 0), ratio=0.4, dxfattribs=ATTRIBS))
    msp.add_ellipse(p(20, 0), major_axis=(0, 3, 0), ratio=0.5, start_param=0.5, end_param=4.0, dxfattribs=ATTRIBS)


@sample("spline")
def _(doc, msp):
    tag(msp.add_spline([p(0, 0, 0), p(3, 4, 0), p(7, 2, 0), p(10, 6, 0)], dxfattribs=ATTRIBS))
    msp.add_open_spline([p(20, 0, 0), p(22, 5, 0), p(25, -1, 0), p(28, 4, 0), p(30, 0, 0)], degree=3, dxfattribs=ATTRIBS)
    msp.add_rational_spline(
        [p(40, 0, 0), p(40, 5, 0), p(45, 5, 0)], weights=[1, math.sqrt(0.5), 1], degree=2, dxfattribs=ATTRIBS
    )


@sample("lwpolyline")
def _(doc, msp):
    # A parcel: straight sides, an arc side (bulge), closed; and a polyline with widths.
    parcel = msp.add_lwpolyline(
        [(E, N, 0, 0, 0), (E + 30, N, 0, 0, 0.25), (E + 30, N + 20, 0, 0, 0), (E, N + 20, 0, 0, -0.1)],
        format="xyseb",
        close=True,
        dxfattribs=ATTRIBS,
    )
    tag(parcel)
    msp.add_lwpolyline([(E + 40, N, 0.2, 0.5, 0), (E + 50, N + 5, 0.5, 0.2, 0)], format="xyseb", dxfattribs={"layer": "SURVEY", "elevation": 12.5})


@sample("polyline2d")
def _(doc, msp):
    pl = msp.add_polyline2d([p(0, 0), p(10, 0), p(10, 10)], close=True, dxfattribs=ATTRIBS)
    pl.vertices[1].dxf.bulge = 0.5
    tag(pl)


@sample("polyline3d")
def _(doc, msp):
    tag(msp.add_polyline3d([p(0, 0, 10.1), p(10, 0, 10.4), p(10, 10, 11.2), p(0, 12, 10.9)], dxfattribs=ATTRIBS))


@sample("polyface")
def _(doc, msp):
    mesh = msp.add_polyface(dxfattribs=ATTRIBS)
    mesh.append_face([p(0, 0, 10), p(5, 0, 10.5), p(5, 5, 11), p(0, 5, 10.2)])
    mesh.append_face([p(5, 0, 10.5), p(10, 0, 10.8), p(10, 5, 11.3), p(5, 5, 11)])
    tag(mesh)


@sample("polymesh")
def _(doc, msp):
    mesh = msp.add_polymesh(size=(3, 3), dxfattribs=ATTRIBS)
    for m in range(3):
        for n in range(3):
            mesh.set_mesh_vertex((m, n), p(m * 5, n * 5, 10 + 0.3 * m + 0.2 * n))
    tag(mesh)


@sample("text")
def _(doc, msp):
    doc.styles.add("ARIAL", font="arial.ttf")
    tag(msp.add_text("1001", height=0.25, rotation=30, dxfattribs={"layer": "SURVEY", "style": "ARIAL"}).set_placement(p(0, 0)))
    msp.add_text("Perceel 12a", height=0.5, dxfattribs=ATTRIBS).set_placement(p(10, 0), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text("Kerkstraat", height=1.0, dxfattribs=ATTRIBS).set_placement(p(20, 0), p(40, 5), align=TextEntityAlignment.ALIGNED)
    msp.add_text("Ø 0,50 m ± 2 °", height=0.3, dxfattribs=ATTRIBS).set_placement(p(0, 10))


@sample("mtext")
def _(doc, msp):
    mtext = msp.add_mtext("Opmetingsplan\\Pschaal 1:500 {\\fArial|b1|i0;vet} \\C1;rood", dxfattribs={"layer": "SURVEY", "char_height": 0.5})
    mtext.set_location(p(0, 0), rotation=15, attachment_point=5)
    mtext.dxf.width = 12
    tag(mtext)


@sample("insert")
def _(doc, msp):
    block = doc.blocks.new("PUNT_MERK", base_point=(0, 0))
    block.add_circle((0, 0), 0.1)
    block.add_line((-0.15, 0), (0.15, 0))
    block.add_attdef("NR", (0.15, 0.1), dxfattribs={"height": 0.2})
    block.add_attdef("Z", (0.15, -0.3), dxfattribs={"height": 0.15})
    ref = msp.add_blockref("PUNT_MERK", p(0, 0), dxfattribs={"layer": "SURVEY", "xscale": 2, "yscale": 2, "rotation": 45})
    ref.add_auto_attribs({"NR": "1001", "Z": "12.50"})
    tag(ref)
    msp.add_blockref("PUNT_MERK", p(10, 0), dxfattribs={"layer": "SURVEY", "xscale": -1})  # mirrored


@sample("minsert")
def _(doc, msp):
    block = doc.blocks.new("BOOM")
    block.add_circle((0, 0), 1.5)
    msp.add_blockref("BOOM", p(0, 0), dxfattribs={"layer": "SURVEY", "row_count": 3, "column_count": 4, "row_spacing": 5, "column_spacing": 6})


@sample("hatch_solid")
def _(doc, msp):
    hatch = msp.add_hatch(color=2, dxfattribs=ATTRIBS)
    hatch.paths.add_polyline_path([(E, N), (E + 10, N), (E + 10, N + 10), (E, N + 10)], is_closed=True)
    tag(hatch)


@sample("hatch_pattern_islands")
def _(doc, msp):
    hatch = msp.add_hatch(color=7, dxfattribs=ATTRIBS)
    hatch.set_pattern_fill("ANSI31", scale=0.5, angle=15)
    hatch.paths.add_polyline_path([(E, N), (E + 20, N), (E + 20, N + 20), (E, N + 20)], is_closed=True, flags=1)
    hatch.paths.add_polyline_path([(E + 5, N + 5), (E + 8, N + 5), (E + 8, N + 8), (E + 5, N + 8)], is_closed=True, flags=16)
    hatch.paths.add_polyline_path([(E + 12, N + 12, 0.4), (E + 16, N + 12, 0), (E + 16, N + 16, 0), (E + 12, N + 16, 0)], is_closed=True, flags=16)


@sample("hatch_edges")
def _(doc, msp):
    hatch = msp.add_hatch(color=4, dxfattribs=ATTRIBS)
    hatch.set_pattern_fill("NET", scale=1)
    path = hatch.paths.add_edge_path()
    path.add_line((E, N), (E + 10, N))
    path.add_arc((E + 10, N + 5), radius=5, start_angle=-90, end_angle=90)
    path.add_ellipse((E + 5, N + 10), major_axis=(5, 0), ratio=0.4, start_angle=0, end_angle=180)
    path.add_line((E, N + 10), (E, N))


@sample("hatch_gradient")
def _(doc, msp):
    hatch = msp.add_hatch(dxfattribs=ATTRIBS)
    hatch.set_gradient((30, 144, 255), (255, 255, 255), rotation=45)
    hatch.paths.add_polyline_path([(E, N), (E + 10, N), (E + 5, N + 8)], is_closed=True)


@sample("solid_trace_3dface")
def _(doc, msp):
    msp.add_solid([p(0, 0), p(4, 0), p(0, 4), p(4, 4)], dxfattribs=ATTRIBS)
    msp.add_trace([p(10, 0), p(14, 0), p(10, 1), p(14, 1)], dxfattribs=ATTRIBS)
    msp.add_3dface([p(20, 0, 10), p(24, 0, 11), p(24, 4, 12), p(20, 4, 10.5)], dxfattribs=ATTRIBS)


@sample("dimension_linear")
def _(doc, msp):
    msp.add_linear_dim(base=p(0, -3), p1=p(0, 0), p2=p(12.34, 0), dimstyle="EZDXF", dxfattribs=ATTRIBS).render()
    msp.add_aligned_dim(p1=p(20, 0), p2=p(30, 7), distance=2, dimstyle="EZDXF", dxfattribs=ATTRIBS).render()


@sample("dimension_angular")
def _(doc, msp):
    msp.add_angular_dim_3p(base=p(5, 5), center=p(0, 0), p1=p(10, 0), p2=p(0, 10), dimstyle="EZDXF", dxfattribs=ATTRIBS).render()
    msp.add_angular_dim_2l(
        base=p(25, 5), line1=(p(20, 0), p(30, 0)), line2=(p(20, 0), p(28, 6)), dimstyle="EZDXF", dxfattribs=ATTRIBS
    ).render()


@sample("dimension_radial")
def _(doc, msp):
    msp.add_circle(p(0, 0), 5, dxfattribs=ATTRIBS)
    msp.add_radius_dim(center=p(0, 0), radius=5, angle=45, dimstyle="EZDXF", dxfattribs=ATTRIBS).render()
    msp.add_circle(p(20, 0), 3, dxfattribs=ATTRIBS)
    msp.add_diameter_dim(center=p(20, 0), radius=3, angle=30, dimstyle="EZDXF", dxfattribs=ATTRIBS).render()


@sample("dimension_ordinate")
def _(doc, msp):
    msp.add_ordinate_x_dim(feature_location=p(5, 0), offset=(0, 3), origin=p(0, 0), dimstyle="EZDXF", dxfattribs=ATTRIBS).render()
    msp.add_ordinate_y_dim(feature_location=p(0, 5), offset=(3, 0), origin=p(0, 0), dimstyle="EZDXF", dxfattribs=ATTRIBS).render()


@sample("dimension_arc")
def _(doc, msp):
    msp.add_arc(p(0, 0), 5, 0, 90, dxfattribs=ATTRIBS)
    msp.add_arc_dim_3p(base=p(4, 4), center=p(0, 0), p1=p(5, 0), p2=p(0, 5), dimstyle="EZDXF", dxfattribs=ATTRIBS).render()


@sample("leader")
def _(doc, msp):
    msp.add_leader([p(0, 0), p(3, 3), p(6, 3)], dimstyle="EZDXF", dxfattribs=ATTRIBS)


@sample("mleader")
def _(doc, msp):
    builder = msp.add_multileader_mtext("Standard", dxfattribs=ATTRIBS)
    builder.set_content("Grenspaal 12", char_height=0.5)
    builder.add_leader_line(mleader.ConnectionSide.left, [Vec2(p(-5, -3))])
    builder.build(insert=Vec2(p(0, 0)))


@sample("ray_xline")
def _(doc, msp):
    msp.add_ray(p(0, 0), (1, 1, 0), dxfattribs=ATTRIBS)
    msp.add_xline(p(10, 0), (0, 1, 0), dxfattribs=ATTRIBS)


@sample("image")
def _(doc, msp):
    image_def = doc.add_image_def(filename="orthofoto.png", size_in_pixel=(640, 480))
    msp.add_image(image_def, insert=p(0, 0), size_in_units=(64, 48), rotation=0, dxfattribs=ATTRIBS)


@sample("wipeout")
def _(doc, msp):
    msp.add_wipeout([p(0, 0), p(5, 0), p(5, 2), p(0, 2)], dxfattribs=ATTRIBS)


@sample("tolerance")
def _(doc, msp):
    msp.new_entity("TOLERANCE", {"layer": "SURVEY", "dimstyle": "Standard", "insert": p(0, 0), "content": "{\\Fgdt;j}%%v0.05%%v"})


@sample("mesh")
def _(doc, msp):
    mesh = msp.add_mesh(dxfattribs=ATTRIBS)
    with mesh.edit_data() as data:
        data.vertices = [p(0, 0, 10), p(5, 0, 10.5), p(5, 5, 11), p(0, 5, 10.2)]
        data.faces = [(0, 1, 2, 3)]


@sample("mline")
def _(doc, msp):
    msp.add_mline([p(0, 0), p(10, 0), p(10, 8)], dxfattribs=ATTRIBS)


@sample("underlay_pdf")
def _(doc, msp):
    pdf = doc.add_underlay_def("kadasterplan.pdf", fmt="pdf", name="1")
    msp.add_underlay(pdf, insert=p(0, 0), scale=(1, 1, 1), dxfattribs=ATTRIBS)


@sample("layout_viewport")
def _(doc, msp):
    msp.add_lwpolyline([(E, N), (E + 100, N), (E + 100, N + 60)], dxfattribs=ATTRIBS)
    layout = doc.layouts.new("Plan 1-500")
    layout.page_setup(size=(420, 297), margins=(10, 10, 10, 10), units="mm")
    layout.add_viewport(center=(210, 148.5), size=(380, 257), view_center_point=p(50, 30), view_height=128.5)
    layout.add_text("Opmetingsplan", height=5).set_placement((20, 20))


@sample("table_layers")
def _(doc, msp):
    doc.layers.add("FROZEN", color=5).freeze()
    doc.layers.add("LOCKED", color=6).lock()
    doc.layers.add("OFF", color=7).off()
    noplot = doc.layers.add("NOPLOT", color=8)
    noplot.dxf.plot = 0
    doc.layers.add("TRUECOLOR", true_color=colors.rgb2int((200, 30, 30)), lineweight=50, transparency=0.3)
    doc.layers.add("DASHED", linetype="DASHED")
    for name in ("FROZEN", "LOCKED", "OFF", "NOPLOT", "TRUECOLOR", "DASHED"):
        msp.add_line(p(0, 0), p(1, 1), dxfattribs={"layer": name})


@sample("table_linetypes")
def _(doc, msp):
    doc.linetypes.add("MERC_DASH", [1.0, 0.5, -0.25, 0.0, -0.25], description="Mercator dash __ . __")
    doc.linetypes.add(
        "MERC_GAS", pattern='A,.5,-.2,["GAS",STANDARD,S=.1,U=0.0,X=-0.1,Y=-.05],-.25', description="Gas ---- GAS ----", length=0.95
    )
    msp.add_line(p(0, 0), p(20, 0), dxfattribs={"linetype": "MERC_DASH"})
    msp.add_line(p(0, 2), p(20, 2), dxfattribs={"linetype": "MERC_GAS", "ltscale": 2})


@sample("table_styles")
def _(doc, msp):
    doc.styles.add("ARIAL", font="arial.ttf")
    doc.styles.add("ROMANS", font="romans.shx").dxf.width = 0.8
    doc.styles.add("OBLIQUE", font="isocp.shx").dxf.oblique = 15
    for i, name in enumerate(("ARIAL", "ROMANS", "OBLIQUE")):
        msp.add_text(name, height=0.5, dxfattribs={"style": name}).set_placement(p(0, i * 2))


@sample("table_dimstyles")
def _(doc, msp):
    dimstyle = doc.dimstyles.new("MERCATOR_500")
    dimstyle.dxf.dimtxt = 2.5
    dimstyle.dxf.dimscale = 0.5
    dimstyle.dxf.dimdec = 2
    dimstyle.dxf.dimdsep = ord(",")
    dimstyle.dxf.dimasz = 1.5
    msp.add_linear_dim(base=p(0, -3), p1=p(0, 0), p2=p(8.25, 0), dimstyle="MERCATOR_500").render()


@sample("table_ucs_view_vport")
def _(doc, msp):
    doc.ucs.new("LAMBERT72_LOCAL", dxfattribs={"origin": p(0, 0, 0), "xaxis": (1, 0, 0), "yaxis": (0, 1, 0)})
    doc.views.new("OVERZICHT", dxfattribs={"center": p(50, 50), "height": 200, "width": 300})
    vport = doc.viewports.get("*Active")[0]
    vport.dxf.center = p(50, 50)
    vport.dxf.height = 200
    msp.add_line(p(0, 0), p(100, 100))


@sample("groups")
def _(doc, msp):
    a = msp.add_line(p(0, 0), p(10, 0), dxfattribs=ATTRIBS)
    b = msp.add_circle(p(5, 5), 1, dxfattribs=ATTRIBS)
    doc.groups.new("PERCEEL_12A").set_data([a, b])


@sample("xdata_xrecord")
def _(doc, msp):
    doc.appids.add("PYTHAGORAS")
    line = msp.add_line(p(0, 0), p(10, 0), dxfattribs=ATTRIBS)
    line.set_xdata(APP, [(1000, "grenslijn"), (1002, "{"), (1040, 0.5), (1071, 123456), (1002, "}"), (1010, p(0, 0, 0))])
    line.set_xdata("PYTHAGORAS", [(1000, "opaque"), (1004, b"\x01\x02\x03")])
    dictionary = doc.rootdict.add_new_dict("MERCATOR")
    xrecord = dictionary.add_xrecord("SETTINGS")
    xrecord.extend([(1, "crs"), (1, "EPSG:31370"), (40, 0.001), (70, 2)])


work = tempfile.mkdtemp(prefix="mercator-s4-")
archive = zipfile.ZipFile(OUT, "w")
failed = False
for name, build in SAMPLES.items():
    if name.startswith(("dimension", "leader", "mleader", "table_dimstyles", "tolerance")):
        setup = ["styles", "dimstyles"]
    elif name in ("table_layers", "table_linetypes"):
        setup = ["linetypes"]
    else:
        setup = False
    doc, msp = new(setup)
    build(doc, msp)
    path = os.path.join(work, f"{name}.dxf")
    doc.saveas(path)
    auditor = ezdxf.readfile(path).audit()
    if auditor.errors:
        failed = True
    print(f"{name}: {os.path.getsize(path)} bytes, audit errors {len(auditor.errors)}, fixes {len(auditor.fixes)}")
    with open(path, "rb") as f:
        # A fixed timestamp, so the archive changes only when a sample does.
        archive.writestr(zipfile.ZipInfo(f"{name}.dxf", date_time=(1980, 1, 1, 0, 0, 0)), f.read(), zipfile.ZIP_DEFLATED, 9)
archive.close()
shutil.rmtree(work)
print(f"{len(SAMPLES)} samples, {os.path.getsize(OUT)} bytes in {OUT}")
sys.exit(1 if failed else 0)
