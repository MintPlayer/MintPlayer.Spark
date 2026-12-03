import { MAX_ELEMENTS, MAX_LINETYPES } from './linetypes';

/**
 * The view uniforms every pass shares. `u_origin` is the tile's origin minus the view centre, subtracted in Float64 on
 * the CPU (D10): the GPU only ever adds two small Float32 numbers, so Lambert magnitudes never reach it.
 */
const VIEW = /* glsl */ `
uniform vec2 u_origin;
uniform vec2 u_scale;
uniform float u_pixel;
uniform float u_width;
`;

/** Dashes along the line, continuous across a polyline's vertices because the distance is (D16). */
const DASH = /* glsl */ `
uniform float u_dash[${MAX_LINETYPES * (MAX_ELEMENTS + 1)}];
uniform float u_ltscale;

bool inGap(int lt, float dist) {
  if (lt == 0) return false;
  int row = lt * ${MAX_ELEMENTS + 1};
  float total = u_dash[row] * u_ltscale;
  // A pattern under two pixels reads as a continuous line, as in AutoCAD.
  if (total < 2.0 * u_pixel) return false;
  float m = mod(dist, total);
  float at = 0.0;
  for (int i = 0; i < ${MAX_ELEMENTS}; i++) {
    float e = u_dash[row + 1 + i] * u_ltscale;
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
 * skips its fragments, and a tile drawn whole at a deep zoom costs only its vertex work.
 */
const CULL = /* glsl */ `
bool offscreen(vec2 lo, vec2 hi) {
  return any(greaterThan(lo * u_scale, vec2(1.0))) || any(lessThan(hi * u_scale, vec2(-1.0)));
}
`;

const COVERAGE = /* glsl */ `
float coverage(float sidePx) {
  return clamp(u_width * 0.5 + 0.5 - abs(sidePx), 0.0, 1.0);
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

export const SEGMENT_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${CULL}
layout(location = 0) in vec2 a_a;
layout(location = 1) in vec2 a_b;
layout(location = 2) in float a_dist;
layout(location = 3) in vec4 a_color;
out float v_side;
out float v_dist;
flat out vec4 v_color;

void main() {
  vec2 a = a_a + u_origin;
  vec2 b = a_b + u_origin;
  float halfPx = u_width * 0.5 + 1.0;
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
  gl_Position = vec4(p * u_scale, 0.0, 1.0);
  v_side = side * halfPx;
  v_dist = a_dist + t * len + along;
  v_color = a_color;
}`;

export const SEGMENT_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${DASH}
${COVERAGE}
${SHADE}
in float v_side;
in float v_dist;
flat in vec4 v_color;
out vec4 o_color;

void main() {
  if (inGap(int(v_color.a * 255.0 + 0.5), v_dist)) discard;
  float c = coverage(v_side);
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
uniform int u_steps;
layout(location = 0) in vec2 a_center;
layout(location = 1) in float a_radius;
layout(location = 2) in float a_start;
layout(location = 3) in float a_sweep;
layout(location = 4) in float a_dist;
layout(location = 5) in vec4 a_color;
out vec2 v_local;
out float v_dist;
flat out float v_radius;
flat out vec4 v_color;

void main() {
  vec2 center = a_center + u_origin;
  float halfW = (u_width * 0.5 + 1.0) * u_pixel;
  float dTheta = abs(a_sweep) / float(u_steps);
  float reach = (a_radius + halfW) / cos(dTheta * 0.5);
  if (offscreen(center - reach, center + reach)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int k = gl_VertexID >> 1;
  bool outer = (gl_VertexID & 1) == 1;
  float t = float(k) / float(u_steps);
  float angle = a_start + a_sweep * t;
  float r = outer ? reach : max(a_radius - halfW, 0.0);
  vec2 local = vec2(cos(angle), sin(angle)) * r;
  gl_Position = vec4((center + local) * u_scale, 0.0, 1.0);
  v_local = local;
  v_dist = a_dist + a_radius * abs(a_sweep) * t;
  v_radius = a_radius;
  v_color = a_color;
}`;

export const ARC_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${DASH}
${COVERAGE}
${SHADE}
in vec2 v_local;
in float v_dist;
flat in float v_radius;
flat in vec4 v_color;
out vec4 o_color;

void main() {
  if (inGap(int(v_color.a * 255.0 + 0.5), v_dist)) discard;
  float c = coverage((length(v_local) - v_radius) / u_pixel);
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
uniform float u_pointSize;
layout(location = 0) in vec2 a_at;
layout(location = 1) in vec4 a_color;
out vec2 v_px;
flat out vec4 v_color;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float halfPx = u_pointSize * 0.5 + 1.0;
  gl_Position = vec4((a_at + u_origin + corner * halfPx * u_pixel) * u_scale, 0.0, 1.0);
  v_px = corner * halfPx;
  v_color = a_color;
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
 * Text (S7): one instanced quad per glyph, sampling a signed-distance atlas. `u_cell` is the atlas cell in pixels and
 * `u_cap` the cap height in atlas pixels, which maps a text's height (DXF's height is the capitals') to the cell.
 */
export const GLYPH_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
uniform vec2 u_cell;
uniform vec2 u_cellOrigin;
uniform float u_cap;
uniform vec2 u_atlasCells;
layout(location = 0) in vec2 a_at;
layout(location = 1) in float a_height;
layout(location = 2) in float a_rotation;
layout(location = 3) in float a_width;
layout(location = 4) in float a_cell;
layout(location = 5) in vec4 a_color;
out vec2 v_uv;
flat out vec4 v_color;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  // Below a pixel the glyph is not drawn: the vertices collapse and the quad has no area.
  float scale = a_height / u_cap;
  if (a_height < u_pixel) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 px = corner * u_cell - u_cellOrigin;
  vec2 local = vec2(px.x * a_width, px.y) * scale;
  float c = cos(a_rotation);
  float s = sin(a_rotation);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  gl_Position = vec4((a_at + u_origin + rotated) * u_scale, 0.0, 1.0);
  float column = mod(a_cell, u_atlasCells.x);
  float row = floor(a_cell / u_atlasCells.x);
  v_uv = (vec2(column, row) + vec2(corner.x, 1.0 - corner.y)) / u_atlasCells;
  v_color = a_color;
}`;

export const GLYPH_FS = /* glsl */ `#version 300 es
precision highp float;
${SHADE}
uniform sampler2D u_atlas;
in vec2 v_uv;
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
uniform vec2 u_scale;
uniform vec2 u_size;
// The texture's part the quad shows: its corners' coordinates (u0, v0) and (u1, v1), from the quad's bottom left.
uniform vec4 u_crop;
out vec2 v_uv;

void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  gl_Position = vec4((u_origin + corner * u_size) * u_scale, 0.0, 1.0);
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

/** Hatches: earcut's triangles, solid or with the pattern's parallel lines drawn in the shader (D16). */
export const HATCH_VS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
layout(location = 0) in vec2 a_pos;
layout(location = 1) in float a_angle;
layout(location = 2) in float a_phase;
layout(location = 3) in float a_spacing;
layout(location = 4) in vec4 a_color;
out float v_phase;
flat out float v_spacing;
flat out vec4 v_color;

void main() {
  gl_Position = vec4((a_pos + u_origin) * u_scale, 0.0, 1.0);
  vec2 n = vec2(-sin(a_angle), cos(a_angle));
  v_phase = a_spacing > 0.0 ? a_phase + dot(a_pos, n) / a_spacing : 0.0;
  v_spacing = a_spacing;
  v_color = a_color;
}`;

export const HATCH_FS = /* glsl */ `#version 300 es
precision highp float;
${VIEW}
${SHADE}
in float v_phase;
flat in float v_spacing;
flat in vec4 v_color;
out vec4 o_color;

void main() {
  if (v_spacing <= 0.0) {
    o_color = wash(v_color.rgb, 0.35);
    return;
  }
  // Lines closer than three pixels would be a grey wash: draw them as a light fill instead.
  if (v_spacing < 3.0 * u_pixel) {
    o_color = wash(v_color.rgb, 0.2);
    return;
  }
  float px = abs(fract(v_phase + 0.5) - 0.5) * v_spacing / u_pixel;
  float c = clamp(u_width * 0.5 + 0.5 - px, 0.0, 1.0);
  if (c <= 0.0) discard;
  o_color = shade(v_color.rgb, c);
}`;
