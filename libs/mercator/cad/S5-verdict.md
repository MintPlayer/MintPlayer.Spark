# S5 verdict: the animation in the model (#850, D15)

**Verdict: it works as R1 proposed.** The animation is typed members of the model, stored by the records as every other member, and
carried through DXF and DWG as Mercator's own XRecords.

## The members

All in `Mercator.Cad/pg/animation.pg` (plain numbers, every class builds with no arguments, so the records store them in place):

- `AnimationProperty` (Move, Rotate, Scale, Colour, Opacity, Vertex) and `AnimationEasing` (Linear, EaseIn, EaseOut, EaseInOut, Step).
- `AnimationKey { time, easing, values: List<f64> }`. `values` is laid out by the property: (x, y, z) for move and vertex, (angle) for
  rotate, (factor) for scale, (r, g, b) for colour, (opacity) for opacity.
- `AnimationTrack { clip, property, baseX/Y/Z, vertex, keys }` (the base point is for rotate and scale, `vertex` for a vertex track).
- `EntityAnimation { tracks }` is `Entity.animation` (null by default); `LayerAnimation { tracks }` is `Layer.animation`.
- `AnimationClip { id, name, duration, loops }` and the list of them is **`CadHeader.animationClips`**.

## Where the clips live: the head (CadHeader), not a root XRecord

- The head is always loaded (cells are loaded by part), so a clip list needs no lookup of a record by name.
- `headerCommand` already edits header members with undo (`{op: 'header'}`), so the Timeline window's clip edits need no new operation, and
  no handle has to be allocated for a new record.
- A root XRecord would need `rootRecordCommand`, a handle, and a root dictionary the drawing may lack; the model would then depend on the
  DWG's dictionary, which D15 rejects.
- The DXF/DWG carry them as an XRecord of the root dictionary only on export.

## The golden

`conformance/records-schema.golden.txt` changes only by additions: the three classes `AnimationClip`, `AnimationKey`, `AnimationTrack`
(and `EntityAnimation`, `LayerAnimation`), an `animation = null` line in every entity class and in `Layer`, and `animationClips = []` in
`CadHeader`. No member was renamed or removed, so `recordSchema` stays 3 and no migration is needed. An entity without animation stores
nothing extra (members equal to their default are left out of a record: tested).

## The C# twin

`dotnet build libs/mercator/cad/Mercator.Cad` builds (exit 0) with the new `.pg` members.

## Stored size of a realistic animation

A polyline of 20 vertices, each vertex with its own track of 10 keys, plus move, rotate and scale tracks of 10 keys (23 tracks, 230 keys):
the entity's record is 24 084 bytes of JSON, of which the `animation` member is 22 762 bytes (about 100 bytes a key, as keys are objects
with `$t`). The XRecord in a DXF/DWG is compact arrays, `[time, easing, values...]`, so it is smaller than that. This is more than the
16 KB an entity's XDATA can hold, which is why XRecords of the extension dictionary carry it and XDATA does not.

## DXF and DWG

Tested through `exportDrawing` (cells of 1 and 100 entities): DXF ASCII and binary, AC1032 and AC1015, and DWG AC1032 and AC1015. The
entity's tracks, the layer's tracks and the clips come back equal after `restoreAnimations`, and the XRecords are taken out of the
dictionaries again. AutoCAD itself keeps extension-dictionary XRecords by the format; **this was not checked in AutoCAD.**

## Limits found

- The XRecord has to be given handles by the export (a range above the drawing's seed is reserved, as for exploded line styles).
- A vertex key exists for line, lightweight, 2D and 3D polyline, spline (control points), hatch (polyline edges and line edges) and solid.
  Other types are refused with `AnimationRefused`.
- The opacity does not fit an entity's `transparency` (0 to 90 percent), so `animateEntity` returns it beside the entity.
