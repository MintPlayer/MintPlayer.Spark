import { NO_LAYER } from './layers';
import { MAX_ELEMENTS, MIN_ELEMENT_PX, PX_PER_MM } from './linetypes';

/**
 * The view uniforms every pass shares. `u_origin` is the tile's origin minus the view centre, subtracted in Float64 on
 * the CPU (D10): the GPU only ever adds two small Float32 numbers, so Lambert magnitudes never reach it.
 *
 * `u_view` is the one view matrix (styles PRD D9, `viewMatrix`): a world offset from the view centre to clip space,
 * scaled by the canvas and turned by the view's rotation. Every vertex shader transforms with it. `u_ndcPixel` is a
 * device pixel in clip space, for what stays upright on a turned screen (point symbols, print-size symbols).
 */
const VIEW = /* glsl */ `
uniform vec2 u_origin;
uniform mat2 u_view;
uniform vec2 u_ndcPixel;
uniform float u_pixel;
uniform float u_width;
`;

/**
 * How big a print-size pattern is (styles PRD D4, D31): world units per millimetre on paper, by display mode. `own` is the
 * item's mode (1 printed, 2 fixed, 3 as printed but at least 8 px; 0 is a world-size item, which has no unit here) and
 * `u_display` the view's override of it (0 leaves it). `u_printUnit` is the drawing's scale over 1000. The same rule as
 * `worldPerMm` in linetypes.ts.
 */
const SIZING = /* glsl */ `
uniform float u_printUnit;
uniform int u_display;

// factor: a line's linetype scale (styles PRD D55), 1 for the rest.
float sizeUnit(int own, float smallestMm, float factor) {
  int mode = u_display > 0 ? u_display : own;
  if (mode == 1) return u_printUnit * factor;
  if (mode == 2) return u_pixel * ${PX_PER_MM} * factor;
  return max(u_printUnit * factor, ${MIN_ELEMENT_PX}.0 * u_pixel / max(smallestMm, 0.000001));
}
`;

/**
 * A line's width in pixels (styles PRD D55): its weight in millimetres as the user's display shows it (`u_weights`: 0
 * off, 1 as printed, 2 fixed), never thinner than `u_width`. The same rule as `lineWidthPx` in linetypes.ts.
 */
const WEIGHTS = /* glsl */ `
uniform int u_weights;
uniform float u_weightUnit;

float lineWidthPx(float weightMm) {
  if (u_weights == 1) return max(u_width, weightMm * u_weightUnit / u_pixel);
  if (u_weights == 2) return max(u_width, weightMm * ${PX_PER_MM});
  return u_width;
}
`;

/** Dashes along the line, continuous across a polyline's vertices because the distance is (D16). */
const DASH = /* glsl */ `
${SIZING}
uniform highp sampler2D u_dash;
uniform float u_ltscale;

// The data texture (D22): a row per linetype, RGBA32F texels: its total length, element count, mode and smallest
// element, then the elements four to a texel. A print-size row is in millimetres, scaled by its display mode. factor:
// the line's own linetype scale times the drawing's (styles PRD D55).
bool inGap(int lt, float dist, float factor) {
  if (lt == 0) return false;
  vec4 head = texelFetch(u_dash, ivec2(0, lt), 0);
  int own = int(head.z + 0.5);
  float unit = own == 0 ? u_ltscale * factor : sizeUnit(own, head.w, factor);
  float total = head.x * unit;
  // A pattern under two pixels reads as a continuous line, as in AutoCAD.
  if (total < 2.0 * u_pixel) return false;
  float m = mod(dist, total);
  float at = 0.0;
  int count = int(head.y + 0.5);
  for (int i = 0; i < ${MAX_ELEMENTS}; i++) {
    if (i >= count) break;
    float e = texelFetch(u_dash, ivec2(1 + i / 4, lt), 0)[i & 3] * unit;
    float len = e == 0.0 ? u_pixel : abs(e);
    if (m < at + len) return e < 0.0;
    at += len;
    if (at >= total) break;
  }
  return false;
}
`;

/**
 * An instance whose box misses the view collapses all its vertices onto one point outside the clip volume: the GPU
 * skips its fragments, and a tile drawn whole at a deep zoom costs only its vertex work. The box is turned with the
 * view and boxed again in clip space: its centre by `u_view`, its half extent by the matrix's absolute values.
 */
const CULL = /* glsl */ `
bool offscreen(vec2 lo, vec2 hi) {
  vec2 centre = u_view * ((lo + hi) * 0.5);
  vec2 reach = mat2(abs(u_view[0]), abs(u_view[1])) * ((hi - lo) * 0.5);
  return any(greaterThan(abs(centre) - reach, vec2(1.0)));
}
`;

const COVERAGE = /* glsl */ `
float coverage(float sidePx) {
  return clamp(u_width * 0.5 + 0.5 - abs(sidePx), 0.0, 1.0);
}
// A line of its own width (styles PRD D55).
float coverageOf(float sidePx, float widthPx) {
  return clamp(widthPx * 0.5 + 0.5 - abs(sidePx), 0.0, 1.0);
}
`;

/**
 * A fragment's colour at coverage `c`, premultiplied. The layer pass of a raster (D33, PRD §5.16) sets `u_hard`: the
 * colour then carries a layer's id, so a fragment past half coverage writes it whole, with blending off, and any other is
 * dropped. A wash (a fill's translucent colour) writes it whole there too. Fragment shaders only: a vertex shader cannot
 * discard.
 */
const SHADE = /* glsl */ `
uniform float u_hard;
vec4 shade(vec3 rgb, float c) {
  if (u_hard > 0.5) {
    if (c < 0.5) discard;
    return vec4(rgb, 1.0);
  }
  return vec4(rgb * c, c);
}
vec4 wash(vec3 rgb, float alpha) {
  return u_hard > 0.5 ? vec4(rgb, 1.0) : vec4(rgb * alpha, alpha);
}
`;

/**
 * The layer state (§5.21): a texel per layer, its colour and in alpha 1 shown, 0.5 off, 0 frozen. `a_layer` is a
 * primitive's own layer in 15 bits with the ByLayer flag in the 16th, then its top-level layer. A vertex shader drops a
 * primitive its layers hide: its own layer off or frozen, or its top-level layer frozen. A ByLayer one takes its layer's
 * colour. `u_layerState` is off for a raster's passes, which draw what they are given.
 */
const LAYERS = /* glsl */ `
uniform highp sampler2D u_layers;
uniform bool u_layerState;

vec4 layerTexel(uint index) {
  return texelFetch(u_layers, ivec2(int(index & 255u), int(index >> 8u)), 0);
}

// The colour under the layer state, or alpha -1 when the primitive is hidden.
vec4 layered(vec4 color, uvec4 layer) {
  if (!u_layerState) return color;
  uint own = layer.x | ((layer.y & 127u) << 8u);
  uint top = layer.z | (layer.w << 8u);
  if (top != ${NO_LAYER}u && layerTexel(top).a < 0.25) return vec4(0.0, 0.0, 0.0, -1.0);
  if (own == ${NO_LAYER}u) return color;
  vec4 state = layerTexel(own);
  if (state.a < 0.75) return vec4(0.0, 0.0, 0.0, -1.0);
  return (layer.y & 128u) != 0u ? vec4(state.rgb, color.a) : color;
}
`;

export const SEGMENT_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${CULL}
${LAYERS}
${WEIGHTS}
layout(location = 0) in vec2 a_a;
layout(location = 1) in vec2 a_b;
layout(location = 2) in float a_dist;
layout(location = 3) in vec4 a_color;
layout(location = 4) in uvec4 a_layer;
// Its pen (styles PRD D55): its weight in millimetres and its linetype's factor.
layout(location = 5) in vec2 a_pen;
out float v_side;
out float v_dist;
// Where the fragment is along the segment, in pixels from its start, and the segment's length: past an end is the round
// cap (styles PRD D56).
out float v_along;
flat out float v_length;
// The distances at its ends: a cap past an end takes the dash or gap at that end (styles PRD D55).
flat out vec2 v_range;
flat out vec4 v_color;
flat out float v_width;
flat out float v_factor;

void main() {
  vec4 color = layered(a_color, a_layer);
  if (color.a < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 a = a_a + u_origin;
  vec2 b = a_b + u_origin;
  float width = lineWidthPx(a_pen.x);
  float halfPx = width * 0.5 + 1.0;
  float halfW = halfPx * u_pixel;
  if (offscreen(min(a, b) - halfW, max(a, b) + halfW)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 d = b - a;
  float len = length(d);
  vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float t = float(gl_VertexID >> 1);
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  float along = (t * 2.0 - 1.0) * halfW;
  vec2 p = mix(a, b, t) + dir * along + n * side * halfW;
  gl_Position = vec4(u_view * p, 0.0, 1.0);
  v_side = side * halfPx;
  v_dist = a_dist + t * len + along;
  v_along = (t * len + along) / u_pixel;
  v_length = len / u_pixel;
  v_range = vec2(a_dist, a_dist + len);
  v_color = color;
  v_width = width;
  v_factor = a_pen.y;
}`;

export const SEGMENT_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${DASH}
${COVERAGE}
${SHADE}
in float v_side;
in float v_dist;
in float v_along;
flat in float v_length;
flat in vec2 v_range;
flat in vec4 v_color;
flat in float v_width;
flat in float v_factor;
out vec4 o_color;

void main() {
  // Half a pixel inside its ends: a cap continues what the line drew last, even where a new dash would start.
  float inset = min(u_pixel * 0.5, (v_range.y - v_range.x) * 0.5);
  if (inGap(int(v_color.a * 255.0 + 0.5), clamp(v_dist, v_range.x + inset, v_range.y - inset), v_factor)) discard;
  // The distance to the segment, not to its line: round caps, and where two segments meet a round join (styles PRD D56).
  float past = max(-v_along, 0.0) + max(v_along - v_length, 0.0);
  float c = coverageOf(length(vec2(past, v_side)), v_width);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;

/**
 * Arcs are instanced strips of `u_steps` quads around the arc, circumscribed so they cover the true arc; the fragment
 * shader measures the distance to the exact circle, so an arc stays round at any zoom whatever the step count.
 */
export const ARC_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${CULL}
${LAYERS}
${WEIGHTS}
uniform int u_steps;
layout(location = 0) in vec2 a_center;
layout(location = 1) in float a_radius;
layout(location = 2) in float a_start;
layout(location = 3) in float a_sweep;
layout(location = 4) in float a_dist;
layout(location = 5) in vec4 a_color;
layout(location = 6) in uvec4 a_layer;
// Its pen (styles PRD D55): its weight in millimetres and its linetype's factor.
layout(location = 7) in vec2 a_pen;
out vec2 v_local;
flat out float v_radius;
// Its start angle, its sweep and the distance at its start: the fragment shader finds where along the arc it is.
flat out vec3 v_arc;
flat out vec4 v_color;
flat out float v_width;
flat out float v_factor;

const float TAU = 6.283185307;

void main() {
  vec4 color = layered(a_color, a_layer);
  if (color.a < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 center = a_center + u_origin;
  float width = lineWidthPx(a_pen.x);
  float halfW = (width * 0.5 + 1.0) * u_pixel;
  // The strip reaches past each end by the round cap's angle (styles PRD D56), and never more than a full turn.
  float cap = halfW < a_radius ? asin(halfW / a_radius) : TAU;
  float span = min(abs(a_sweep) + 2.0 * cap, TAU);
  float dTheta = span / float(u_steps);
  float reach = (a_radius + halfW) / cos(dTheta * 0.5);
  if (offscreen(center - reach, center + reach)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int k = gl_VertexID >> 1;
  bool outer = (gl_VertexID & 1) == 1;
  float t = float(k) / float(u_steps);
  float turn = a_sweep < 0.0 ? -1.0 : 1.0;
  float angle = a_start + turn * (span * t - (span - abs(a_sweep)) * 0.5);
  float r = outer ? reach : max(a_radius - halfW, 0.0);
  vec2 local = vec2(cos(angle), sin(angle)) * r;
  gl_Position = vec4(u_view * (center + local), 0.0, 1.0);
  v_local = local;
  v_radius = a_radius;
  v_arc = vec3(a_start, a_sweep, a_dist);
  v_color = color;
  v_width = width;
  v_factor = a_pen.y;
}`;

export const ARC_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${DASH}
${COVERAGE}
${SHADE}
in vec2 v_local;
flat in float v_radius;
flat in vec3 v_arc;
flat in vec4 v_color;
flat in float v_width;
flat in float v_factor;
out vec4 o_color;

const float TAU = 6.283185307;

void main() {
  float start = v_arc.x;
  float sweep = abs(v_arc.y);
  float arcLength = v_radius * sweep;
  // How far round from the start the fragment is, in the arc's own direction.
  float angle = atan(v_local.y, v_local.x);
  float turned = mod(v_arc.y < 0.0 ? start - angle : angle - start, TAU);
  float along;
  float sidePx;
  if (turned <= sweep) {
    along = turned * v_radius;
    sidePx = (length(v_local) - v_radius) / u_pixel;
  } else {
    // Past an end: the round cap of the nearer one (styles PRD D56).
    float end = start + v_arc.y;
    float toStart = length(v_local - vec2(cos(start), sin(start)) * v_radius);
    float toEnd = length(v_local - vec2(cos(end), sin(end)) * v_radius);
    along = toStart < toEnd ? 0.0 : arcLength;
    sidePx = min(toStart, toEnd) / u_pixel;
  }
  // Half a pixel inside its ends, as a segment's: a cap continues what the arc drew last.
  float inset = min(u_pixel * 0.5, arcLength * 0.5);
  if (inGap(int(v_color.a * 255.0 + 0.5), v_arc.z + clamp(along, inset, arcLength - inset), v_factor)) discard;
  float c = coverageOf(sidePx, v_width);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;

/**
 * A point (D16): the drawing's `$PDMODE` symbol (`PointSymbol`), `u_pointSize` pixels across whatever the scale. Survey
 * point styles, with their own figures and sizes, come with Stage 3.
 */
export const POINT_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${LAYERS}
uniform float u_pointSize;
/** 0 every point, 1 those that lie under everything else (LayerState.under), 2 the others. */
uniform int u_part;
layout(location = 0) in vec2 a_at;
layout(location = 1) in vec4 a_color;
layout(location = 2) in uvec4 a_layer;
out vec2 v_px;
flat out vec4 v_color;

void main() {
  vec4 color = layered(a_color, a_layer);
  if (color.a < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Also where the layer state itself isn't applied, as in a stored raster: the order is the same there.
  if (u_part != 0) {
    uint own = a_layer.x | ((a_layer.y & 127u) << 8u);
    float state = own == ${NO_LAYER}u ? 1.0 : layerTexel(own).a;
    if ((state > 0.75 && state < 0.95) != (u_part == 1)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
  }
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float halfPx = u_pointSize * 0.5 + 1.0;
  // The quad is a screen square at the point's place: a symbol stays upright on a turned view.
  gl_Position = vec4(u_view * (a_at + u_origin) + corner * halfPx * u_ndcPixel, 0.0, 1.0);
  v_px = corner * halfPx;
  v_color = color;
}`;

export const POINT_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${SHADE}
uniform float u_pointSize;
/** 0 a dot, 1 nothing, 2 a plus, 3 a cross, 4 a tick upward. */
uniform int u_pointFigure;
/** A circle (x) and a square (y) around the figure, each 0 or 1. */
uniform vec2 u_pointFrame;
in vec2 v_px;
flat in vec4 v_color;
out vec4 o_color;

/** From p to the segment from -a to a along x: a plus's arm, or a cross's turned by 45°. */
float arm(vec2 p, float a) {
  return length(vec2(max(abs(p.x) - a, 0.0), p.y));
}

void main() {
  float r = u_pointSize * 0.5;
  vec2 p = v_px;
  bool framed = u_pointFrame.x > 0.5 || u_pointFrame.y > 0.5;
  // Each part gives its distance from a one-pixel stroke's centre, or for the dot from a disc's edge plus half a pixel.
  float d = 1e9;
  if (u_pointFigure == 0) {
    // A dot: the whole symbol alone, the centre inside a frame.
    float dot = framed ? max(0.5, r * 0.2) : r;
    d = max(length(p) - dot + 0.5, 0.0);
  } else if (u_pointFigure == 2) {
    d = min(arm(p, r), arm(p.yx, r));
  } else if (u_pointFigure == 3) {
    vec2 q = vec2(p.x + p.y, p.x - p.y) * 0.70710678;
    d = min(arm(q, r), arm(q.yx, r));
  } else if (u_pointFigure == 4) {
    d = length(p - vec2(0.0, clamp(p.y, 0.0, r)));
  }
  if (u_pointFrame.x > 0.5) d = min(d, abs(length(p) - r));
  if (u_pointFrame.y > 0.5) {
    vec2 q = abs(p) - vec2(r);
    d = min(d, abs(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0)));
  }
  float c = clamp(1.0 - d, 0.0, 1.0);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;

/**
 * Text (S7, annotation PRD D2): one instanced quad per glyph, sampling a signed-distance atlas that is a texture array, one
 * layer per page. `u_cell` is the atlas cell in pixels and `u_cap` the cap height in atlas pixels, which maps glyph space
 * (text heights, the baseline at the origin) to the cell. An instance is its place, the linear part of the glyph's matrix
 * (a, b, c, d: x' = a gx + c gy, y' = b gx + d gy) and its cell's index across pages: 7 floats, with the 8 attribute bytes
 * 36 bytes, which holds height, width factor, lean, rotation and mirror (the older instance had four of them, 6 floats).
 */
export const GLYPH_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
uniform vec2 u_cell;
uniform vec2 u_cellOrigin;
uniform float u_cap;
uniform vec2 u_atlasCells;
${LAYERS}
layout(location = 0) in vec2 a_at;
layout(location = 1) in vec4 a_matrix;
layout(location = 2) in float a_cell;
layout(location = 3) in vec4 a_color;
layout(location = 4) in uvec4 a_layer;
out vec3 v_uv;
flat out vec4 v_color;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  // The glyph's height in the drawing: the length of its y axis. Below a pixel the glyph is not drawn: the vertices
  // collapse and the quad has no area. Nor when its layers hide it.
  float height = length(a_matrix.zw);
  vec4 color = layered(a_color, a_layer);
  if (height < u_pixel || color.a < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // The cell's corner in text heights from the pen position, then through the glyph's matrix.
  vec2 glyph = (corner * u_cell - u_cellOrigin) / u_cap;
  vec2 local = vec2(a_matrix.x * glyph.x + a_matrix.z * glyph.y, a_matrix.y * glyph.x + a_matrix.w * glyph.y);
  gl_Position = vec4(u_view * (a_at + u_origin + local), 0.0, 1.0);
  float pageCells = u_atlasCells.x * u_atlasCells.y;
  float page = floor(a_cell / pageCells);
  float inPage = a_cell - page * pageCells;
  float column = mod(inPage, u_atlasCells.x);
  float row = floor(inPage / u_atlasCells.x);
  v_uv = vec3((vec2(column, row) + vec2(corner.x, 1.0 - corner.y)) / u_atlasCells, page);
  v_color = color;
}`;

export const GLYPH_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;
${SHADE}
uniform sampler2DArray u_atlas;
in vec3 v_uv;
flat in vec4 v_color;
out vec4 o_color;

void main() {
  float d = texture(u_atlas, v_uv).r;
  float w = max(fwidth(d) * 0.75, 1e-4);
  float c = smoothstep(0.5 - w, 0.5 + w, d);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;

/**
 * The overview (S1): one quad per tile from its raster. `u_origin` is the raster's corner minus the view centre (Float64
 * on the CPU) and `u_size` its extent in metres; the raster is premultiplied, as everything drawn into it.
 */
export const IMPOSTOR_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 u_origin;
uniform mat2 u_view;
uniform vec2 u_size;
// The texture's part the quad shows: its corners' coordinates (u0, v0) and (u1, v1), from the quad's bottom left.
uniform vec4 u_crop;
out vec2 v_uv;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  gl_Position = vec4(u_view * (u_origin + corner * u_size), 0.0, 1.0);
  v_uv = mix(u_crop.xy, u_crop.zw, corner);
}`;

export const IMPOSTOR_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_image;
in vec2 v_uv;
out vec4 o_color;

void main() {
  o_color = texture(u_image, v_uv);
}`;

/**
 * A stored raster (D33, §5.17), under the layer state (§5.21): its layer image holds each pixel's deciding layer (low
 * byte, high byte) and a flag (255 ByLayer, 128 a colour of its own, 0 no layer), read unfiltered. A pixel whose layer is
 * hidden is dropped, and a ByLayer one takes its layer's colour, keeping its coverage.
 *
 * The layer image is drawn with hard edges and the colour image anti-aliased, so a line's fringe has colour but no layer.
 * Such a pixel takes a neighbouring texel's layer: without it, every hidden line left a faint outline (measured on the
 * DWG, §5.21).
 */
export const RASTER_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_image;
uniform highp sampler2D u_rasterLayer;
uniform highp sampler2D u_layers;
uniform bool u_layerState;
// A sheet (annotation PRD D9): the raster was drawn for the dark screen, where the colour 7 is white. On white paper a pixel of a colour of its
// own that is pure white (premultiplied: every channel is the coverage) is black, as the colour 7 is on paper. A ByLayer pixel takes the layer
// state, which the page gives light colours.
uniform bool u_light;
/** 0 every pixel, 1 those of the points that lie under everything else (LayerState.under), 2 the others. */
uniform int u_part;
in vec2 v_uv;
out vec4 o_color;

const vec2 NEIGHBOURS[8] = vec2[8](
  vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
  vec2(1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0), vec2(-1.0, -1.0)
);

uvec4 layerAt(vec2 uv) {
  return uvec4(texture(u_rasterLayer, uv) * 255.0 + 0.5);
}

void main() {
  vec4 color = texture(u_image, v_uv);
  bool under = false;
  if (u_layerState && color.a > 0.0) {
    uvec4 id = layerAt(v_uv);
    vec2 texel = 1.0 / vec2(textureSize(u_rasterLayer, 0));
    for (int k = 0; k < 8 && id.b == 0u; k++) id = layerAt(v_uv + NEIGHBOURS[k] * texel);
    if (id.b != 0u) {
      uint index = id.r | (id.g << 8u);
      vec4 state = texelFetch(u_layers, ivec2(int(index & 255u), int(index >> 8u)), 0);
      if (state.a < 0.75) discard;
      under = state.a < 0.95;
      if (id.b == 255u) color.rgb = state.rgb * color.a;
      else if (u_light && id.b == 128u && all(lessThan(abs(color.rgb - vec3(color.a)), vec3(0.5 / 255.0)))) color.rgb = vec3(0.0);
    }
  }
  if (u_part != 0 && under != (u_part == 1)) discard;
  o_color = color;
}`;

/** Hatches: earcut's triangles, solid or with the pattern's parallel lines drawn in the shader (D16). */
export const HATCH_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${SIZING}
${LAYERS}
layout(location = 0) in vec2 a_pos;
layout(location = 1) in float a_angle;
layout(location = 2) in float a_phase;
layout(location = 3) in float a_spacing;
layout(location = 4) in vec4 a_color;
layout(location = 5) in uvec4 a_layer;
out float v_phase;
flat out float v_spacing;
flat out float v_alpha;
flat out vec4 v_color;

void main() {
  // A hidden fill's vertices all leave the clip volume, so its triangles draw nothing.
  vec4 color = layered(a_color, a_layer);
  if (color.a < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  gl_Position = vec4(u_view * (a_pos + u_origin), 0.0, 1.0);
  // The fourth byte (fillByte in hatch.ts): the display mode of a print-size fill, whose spacing is then millimetres on
  // paper, and an explicit opacity in 1/63 (0: the default look).
  int code = int(a_color.a * 255.0 + 0.5);
  int mode = code & 3;
  float spacing = mode == 0 ? a_spacing : a_spacing * sizeUnit(mode, a_spacing, 1.0);
  vec2 n = vec2(-sin(a_angle), cos(a_angle));
  v_phase = spacing > 0.0 ? a_phase + dot(a_pos, n) / spacing : 0.0;
  v_spacing = spacing;
  v_alpha = float(code >> 2) / 63.0;
  v_color = color;
}`;

export const HATCH_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${SHADE}
in float v_phase;
flat in float v_spacing;
flat in float v_alpha;
flat in vec4 v_color;
out vec4 o_color;

void main() {
  // A solid is a light wash unless the drawing gave it an opacity (a background colour, a shading, D34, D36).
  if (v_spacing <= 0.0) {
    o_color = wash(v_color.rgb, v_alpha > 0.0 ? v_alpha : 0.35);
    return;
  }
  // Lines closer than three pixels would be a grey wash: draw them as a light fill instead.
  if (v_spacing < 3.0 * u_pixel) {
    o_color = wash(v_color.rgb, v_alpha > 0.0 ? 0.2 * v_alpha : 0.2);
    return;
  }
  float px = abs(fract(v_phase + 0.5) - 0.5) * v_spacing / u_pixel;
  float c = clamp(u_width * 0.5 + 0.5 - px, 0.0, 1.0) * (v_alpha > 0.0 ? v_alpha : 1.0);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;

/**
 * Print-size symbols (styles PRD D31): instances of one geometry in millimetres, placed by the GPU each frame. A
 * symbol's vertex gives a segment's two ends and which corner of its quad it is (kind 0–3: bit 0 the end, bit 1 the
 * side), or a filled triangle's corner (kind 4). `u_mmWorld` is the world units of a millimetre in the mode the symbol is
 * drawn in (`symbolWorldPerMm`), `u_angle` how its angle is taken: the instance's own, or one for all (upright on screen,
 * or north). The segment's ends are turned into pixels, so its width is a pixel count whatever the size and the turn.
 */
export const SYMBOL_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${CULL}
${LAYERS}
uniform float u_mmWorld;
uniform float u_extentMm;
/** Whether the instance's own rotation is used (1), or u_angle for every instance (0). */
uniform float u_ownAngle;
uniform float u_angle;
uniform vec3 u_selectColor;
layout(location = 0) in vec4 a_geom;
layout(location = 1) in float a_kind;
layout(location = 2) in vec4 a_inst;
layout(location = 3) in vec4 a_color;
layout(location = 4) in uvec4 a_layer;
layout(location = 5) in uvec4 a_flags;
out float v_side;
flat out vec4 v_color;

vec2 turn(vec2 v, float c, float s) {
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}

void main() {
  vec4 color = layered(a_color, a_layer);
  if (color.a < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float halfPx = u_width * 0.5 + 1.0;
  float k = u_mmWorld * a_inst.w;
  vec2 centre = a_inst.xy + u_origin;
  float reach = u_extentMm * k + halfPx * u_pixel;
  if (offscreen(centre - reach, centre + reach)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float angle = u_ownAngle > 0.5 ? a_inst.z : u_angle;
  float c = cos(angle);
  float s = sin(angle);
  vec2 at = u_view * centre;
  vec2 a = at + u_view * turn(a_geom.xy, c, s) * k;
  v_color = vec4(a_flags.x != 0u ? u_selectColor : color.rgb, 1.0);
  if (a_kind >= 4.0) {
    v_side = 0.0;
    gl_Position = vec4(a, 0.0, 1.0);
    return;
  }
  // A segment: both ends in pixels from the view centre, then its quad's corner a pixel and a half out.
  vec2 b = at + u_view * turn(a_geom.zw, c, s) * k;
  vec2 pa = a / u_ndcPixel;
  vec2 pb = b / u_ndcPixel;
  vec2 d = pb - pa;
  float len = length(d);
  vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float t = mod(a_kind, 2.0);
  float side = a_kind >= 2.0 ? 1.0 : -1.0;
  vec2 p = mix(pa, pb, t) + dir * (t * 2.0 - 1.0) * halfPx + n * side * halfPx;
  gl_Position = vec4(p * u_ndcPixel, 0.0, 1.0);
  v_side = side * halfPx;
}`;

export const SYMBOL_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${COVERAGE}
${SHADE}
in float v_side;
flat in vec4 v_color;
out vec4 o_color;

void main() {
  float c = coverage(v_side);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;

/**
 * A polygon's triangles in the stencil (annotation PRD D9, D17): a viewport's clip that is not its rectangle, and an
 * image's clip. Positions are offsets from `u_origin`'s opposite: world metres from the view's centre, or device pixels
 * with a `u_view` that maps them to clip space. Nothing is drawn to the colour buffer.
 */
export const CLIP_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 u_origin;
uniform mat2 u_view;
layout(location = 0) in vec2 a_pos;

void main() {
  gl_Position = vec4(u_view * (a_pos + u_origin), 0.0, 1.0);
}`;

export const CLIP_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o_color;

void main() {
  o_color = vec4(0.0);
}`;

/**
 * A tile of an image or of an underlay page (D17, D26, D27): the quad of the tile's unit rectangle through the picture's
 * matrix. `u_origin` is the quad's corner minus the view's centre (Float64 on the CPU), `u_axisX` and `u_axisY` its two
 * edges in the world. `u_crop` is the part of the tile's bitmap shown, from 0 to 1 with y up (the bitmap's rows run down).
 */
export const IMAGE_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 u_origin;
uniform mat2 u_view;
uniform vec2 u_axisX;
uniform vec2 u_axisY;
uniform vec4 u_crop;
out vec2 v_uv;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  gl_Position = vec4(u_view * (u_origin + corner.x * u_axisX + corner.y * u_axisY), 0.0, 1.0);
  vec2 t = mix(u_crop.xy, u_crop.zw, corner);
  v_uv = vec2(t.x, 1.0 - t.y);
}`;

/**
 * The picture's brightness, contrast and fade as AutoCAD's 0 to 100 turned into `u_adjust` by `imageAdjust`: the colour is
 * moved by `shift`, stretched about the middle by `slope`, and mixed with the background by `fade`. The bitmap is
 * premultiplied; the adjustment is on the colour itself, so a transparent edge keeps its coverage.
 */
export const IMAGE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_image;
// x: near-white is see-through, y: one grey scale, z: light and dark turned about (set by the pass for a dark background).
uniform vec3 u_mode;
uniform vec3 u_adjust;
uniform vec3 u_fadeTo;
in vec2 v_uv;
out vec4 o_color;

void main() {
  vec4 t = texture(u_image, v_uv);
  if (t.a <= 0.0) discard;
  vec3 c = t.rgb / t.a;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (u_mode.x > 0.5 && luma > 0.92) discard;
  if (u_mode.y > 0.5) c = vec3(luma);
  if (u_mode.z > 0.5) c = vec3(1.0) - c;
  c = (c - 0.5) * u_adjust.y + 0.5 + u_adjust.x;
  c = mix(clamp(c, 0.0, 1.0), u_fadeTo, u_adjust.z);
  o_color = vec4(c * t.a, t.a);
}`;

/** One flat colour over a quad, for the paper sheet (D9): the vertex shader is the impostor's. */
export const FLAT_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec4 u_flat;
out vec4 o_color;

void main() {
  o_color = u_flat;
}`;
