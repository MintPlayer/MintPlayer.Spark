import { MAX_CUT_PLANES, boxAfterCut, planesIn } from './cut';
import { CutPainter } from './cut-painter';
import { type Look, lookMatrix } from './look';
import {
  type Bounds3,
  type Mat4,
  type Rgba,
  type Vec3,
  mat4Determinant3,
  mat4Invert,
  mat4Multiply,
  unionBounds,
  vec3Add,
  vec3Normalize,
  vec3Scale,
} from './math';
import type { MeshData } from './mesh';
import { MOVE_NUMBERS, type PointBlock, firstOfSlot } from './points';
import { HEIGHT_GLSL, type HeightRange, heightUniforms } from './height-colors';
import { type FlatFaces, type SceneAsk, type ScenePart, type SceneSource, drawingOrder } from './source';

// Draws a scene for a look into a target (docs/mercator_3d_views_PRD.md D3). It knows no window, mouse or canvas size, so the
// window, a picture of an exact size and later a worker all draw through it. Everything that can be decided without WebGL (the
// matrices, the order, what a source gives, the planes of a cut) lives in the pure files it calls.
//
// Colours are drawn premultiplied by their alpha, which is what makes a transparent picture lie on any background without a rim.

const CUT = `
uniform int uCuts;
uniform vec4 uCut[${MAX_CUT_PLANES}];
bool cutAway(vec3 at) {
  for (int i = 0; i < uCuts; i++) if (dot(uCut[i], vec4(at, 1.0)) > 0.0) return true;
  return false;
}`;

const MESH_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
uniform mat4 uMvp;
uniform mat3 uNormal;
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
${HEIGHT_GLSL}
void main() {
  vPos = aPos;
  vNormal = uNormal * aNormal;
  vColor = vec4(byHeight(aColor.rgb, aPos), aColor.a);
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const MESH_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
uniform vec4 uColor;
uniform vec3 uLight;
uniform float uFlip;
out vec4 outColor;
${CUT}
void main() {
  if (cutAway(vPos)) discard;
  // Two-sided: a face seen from behind is lit by its reversed normal. uFlip is -1 for a mirrored node, whose faces wind the other way.
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0) * uFlip;
  float diffuse = max(dot(n, uLight), 0.0);
  vec4 c = uColor * vColor;
  outColor = vec4(c.rgb * (0.35 + 0.65 * diffuse) * c.a, c.a);
}`;

// Lines, and faces without light.
const LINE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aColor;
uniform mat4 uMvp;
out vec3 vPos;
out vec3 vColor;
${HEIGHT_GLSL}
void main() {
  vPos = aPos;
  vColor = byHeight(aColor, aPos);
  gl_Position = uMvp * vec4(aPos, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vPos;
in vec3 vColor;
uniform vec4 uColor;
out vec4 outColor;
${CUT}
void main() {
  if (cutAway(vPos)) discard;
  outColor = vec4(uColor.rgb * vColor * uColor.a, uColor.a);
}`;

// A point is there or it isn't: the cut looks at its place, not at the pixels round it.
/**
 * How many parts of a cloud one draw moves (docs/mercator_field_scans_PRD.md D23). Three vectors a part: with the rest, 64 stay within the
 * 256 vectors that every WebGL 2 has for a vertex shader. A block of more parts is drawn in turns.
 */
const MOVES_A_DRAW = 64;

const POINT_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aColor;
layout(location = 2) in float aSlot;
uniform mat4 uMvp;
uniform float uSize;
uniform int uMoved;
uniform int uSlotFrom;
uniform vec4 uMoves[${3 * MOVES_A_DRAW}];
out vec3 vColor;
${CUT}
${HEIGHT_GLSL}
// Moved inside the block's own numbers, before it is cut or coloured: a moved scan is cut and coloured where it stands.
vec3 moved(vec3 p) {
  if (uMoved == 0) return p;
  int i = 3 * (int(aSlot + 0.5) - uSlotFrom);
  vec4 q = vec4(p, 1.0);
  return vec3(dot(uMoves[i], q), dot(uMoves[i + 1], q), dot(uMoves[i + 2], q));
}
void main() {
  vec3 at = moved(aPos);
  vColor = byHeight(aColor, at);
  gl_Position = cutAway(at) ? vec4(2.0, 2.0, 2.0, 1.0) : uMvp * vec4(at, 1.0);
  gl_PointSize = uSize;
}`;

const POINT_FS = `#version 300 es
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() { outColor = vec4(vColor, 1.0); }`;

interface Program {
  readonly program: WebGLProgram;
  readonly uniforms: Record<string, WebGLUniformLocation | null>;
}

interface Programs {
  readonly mesh: Program;
  readonly line: Program;
  readonly point: Program;
}

/** What the graphics card holds of a mesh, a set of lines or a block of points. */
interface Copy {
  readonly vao: WebGLVertexArrayObject;
  readonly buffers: WebGLBuffer[];
  readonly count: number;
  readonly hasColors: boolean;
  readonly hasSlots?: boolean;
  readonly bytes: number;
  /** The picture that used it last. */
  used: number;
}

/** What a picture is of, and how it looks. */
export interface Picture extends SceneAsk {
  readonly sources: readonly SceneSource[];
  /** Null leaves it transparent. */
  readonly background: Rgba | null;
  /** The size of a point, in pixels of the target. */
  readonly pointSize: number;
  /** Show the heights of the parts that are `byHeight` in colour, between these two. */
  readonly heights?: HeightRange | null;
}

export interface Target {
  /** Null is the canvas itself. */
  readonly framebuffer: WebGLFramebuffer | null;
  /** The size of what is drawn: the whole picture, or its `part`. */
  readonly width: number;
  readonly height: number;
}

export interface Drawn {
  /** Round everything drawn. */
  readonly bounds: Bounds3 | null;
  readonly complete: boolean;
  readonly trimmed: boolean;
}

/** Copies beyond this many bytes are freed, unless the picture being drawn needs them. */
const KEPT_BYTES = 256 * 1024 * 1024;

export class Renderer3D {
  private readonly programs: Programs;
  /** By the mesh, the lines or the points themselves, so a part that stands in the scene thirty times is copied once. */
  private readonly copies = new Map<object, Copy>();
  private bytes = 0;
  private picture = 0;
  private readonly solidCuts: CutPainter;
  private readonly clearCuts: CutPainter;

  /** The cut faces need a stencil in what is drawn on. */
  constructor(private readonly gl: WebGL2RenderingContext) {
    this.solidCuts = new CutPainter(gl);
    this.clearCuts = new CutPainter(gl);
    this.programs = {
      mesh: this.compile(MESH_VS, MESH_FS, ['uMvp', 'uNormal', 'uColor', 'uLight', 'uFlip', 'uCuts', 'uCut', 'uRise', 'uRange']),
      line: this.compile(LINE_VS, LINE_FS, ['uMvp', 'uColor', 'uCuts', 'uCut', 'uRise', 'uRange']),
      point: this.compile(POINT_VS, POINT_FS, ['uMvp', 'uSize', 'uCuts', 'uCut', 'uRise', 'uRange', 'uMoved', 'uSlotFrom', 'uMoves']),
    };
  }

  /** Draws what the sources have now. When that isn't all of it, `complete` says so. */
  draw(picture: Picture, target: Target): Drawn {
    const { gl, programs } = this;
    const { look, background } = picture;
    this.picture++;
    const answers = picture.sources.map((source) => source.ask(picture));
    const parts = answers.flatMap((answer) => answer.parts);
    const bounds = parts.reduce<Bounds3 | null>((all, part) => unionBounds(all, part.bounds), null);
    const matrix = lookMatrix(look, picture.width / picture.height, bounds, picture.part);

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    if (background) gl.clearColor(background[0] * background[3], background[1] * background[3], background[2] * background[3], background[3]);
    else gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    const light = lightOf(look);
    const drawPart = (part: ScenePart): void => {
      if (!part.uncut && boxAfterCut(picture.cut, part.bounds) === 'goes') return;
      if (part.mesh) this.drawMesh(programs.mesh, part, part.mesh, matrix, light, picture);
      if (part.flat) this.drawFlat(programs.line, part, part.flat, matrix, picture);
      if (part.lines) this.drawLines(programs.line, part, part.lines, matrix, picture);
      if (part.points) this.drawPoints(programs.point, part, part.points, matrix, picture);
    };
    const { solid, clear, front } = drawingOrder(parts, look);
    solid.forEach(drawPart);
    this.drawCuts(programs.line, this.solidCuts, solid, matrix, picture);
    if (clear.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      clear.forEach(drawPart);
      this.drawCuts(programs.line, this.clearCuts, clear, matrix, picture);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (front.length > 0) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      front.forEach(drawPart);
    }
    gl.bindVertexArray(null);
    this.freeOldest();
    return { bounds, complete: answers.every((a) => a.complete), trimmed: answers.some((a) => a.trimmed) };
  }

  /** A mesh, lines or points were edited in place, or won't be drawn again: their copy goes. */
  forget(data: object): void {
    this.solidCuts.forget(data);
    this.clearCuts.forget(data);
    const copy = this.copies.get(data);
    if (!copy) return;
    this.gl.deleteVertexArray(copy.vao);
    for (const b of copy.buffers) this.gl.deleteBuffer(b);
    this.copies.delete(data);
    this.bytes -= copy.bytes;
  }

  forgetAll(): void {
    for (const data of [...this.copies.keys()]) this.forget(data);
  }

  dispose(): void {
    this.forgetAll();
    this.solidCuts.dispose();
    this.clearCuts.dispose();
    for (const p of Object.values(this.programs)) this.gl.deleteProgram(p.program);
  }

  private start(p: Program, part: ScenePart, matrix: Mat4, picture: Picture): void {
    const gl = this.gl;
    gl.useProgram(p.program);
    // Multiplied in 64-bit: a far place and a far eye cancel out here, before the graphics card's 32-bit numbers.
    gl.uniformMatrix4fv(p.uniforms['uMvp'], false, Float32Array.from(mat4Multiply(matrix, part.place)));
    const cut = part.uncut ? [] : picture.cut;
    gl.uniform1i(p.uniforms['uCuts'], cut.length);
    if (cut.length > 0) gl.uniform4fv(p.uniforms['uCut'], Float32Array.from(planesIn(cut, part.place)));
    const { rise, range } = heightUniforms(part.byHeight ? picture.heights ?? null : null, part.place);
    gl.uniform4fv(p.uniforms['uRise'], rise);
    gl.uniform2fv(p.uniforms['uRange'], range);
  }

  private drawMesh(p: Program, part: ScenePart, mesh: MeshData, matrix: Mat4, light: Vec3, picture: Picture): void {
    const gl = this.gl;
    const copy = this.copyOf(mesh, (make) => {
      make.attribute(0, mesh.positions, 3);
      make.attribute(1, mesh.normals, 3);
      if (mesh.colors) make.attribute(2, mesh.colors, 4);
      make.indices(mesh.indices);
      return { count: mesh.indices.length, hasColors: !!mesh.colors };
    });
    if (!copy || copy.count === 0) return;
    this.start(p, part, matrix, picture);
    const inv = mat4Invert(part.place);
    // The normal matrix is the inverse's transpose: its columns are the inverse's rows.
    const n = inv ? [inv[0], inv[4], inv[8], inv[1], inv[5], inv[9], inv[2], inv[6], inv[10]] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    gl.uniformMatrix3fv(p.uniforms['uNormal'], false, n);
    gl.uniform4fv(p.uniforms['uColor'], [...part.color]);
    gl.uniform3fv(p.uniforms['uLight'], light);
    gl.uniform1f(p.uniforms['uFlip'], mat4Determinant3(part.place) < 0 ? -1 : 1);
    gl.bindVertexArray(copy.vao);
    if (!copy.hasColors) gl.vertexAttrib4f(2, 1, 1, 1, 1);
    gl.drawElements(gl.TRIANGLES, copy.count, gl.UNSIGNED_INT, 0);
  }

  /** The faces where the cuts open these bodies, in the body's colour and without light on them, and the lines where they go through a sheet. */
  private drawCuts(p: Program, painter: CutPainter, parts: readonly ScenePart[], matrix: Mat4, picture: Picture): void {
    const gl = this.gl;
    painter.paint(parts, picture.cut, (part, others) => {
      this.start(p, part, matrix, { ...picture, cut: others });
      gl.uniform4fv(p.uniforms['uColor'], [...part.color]);
      return (whole) => gl.uniform1i(p.uniforms['uCuts'], whole ? 0 : others.length);
    });
  }

  private drawLines(p: Program, part: ScenePart, lines: Float32Array, matrix: Mat4, picture: Picture): void {
    const gl = this.gl;
    const copy = this.copyOf(lines, (make) => {
      make.attribute(0, lines, 3);
      if (part.lineColors) make.attribute(1, part.lineColors, 3);
      return { count: Math.floor(lines.length / 3), hasColors: !!part.lineColors };
    });
    if (!copy || copy.count === 0) return;
    this.start(p, part, matrix, picture);
    gl.uniform4fv(p.uniforms['uColor'], [...part.color]);
    gl.bindVertexArray(copy.vao);
    if (!copy.hasColors) gl.vertexAttrib3f(1, 1, 1, 1);
    gl.drawArrays(gl.LINES, 0, copy.count);
  }

  private drawFlat(p: Program, part: ScenePart, flat: FlatFaces, matrix: Mat4, picture: Picture): void {
    const gl = this.gl;
    const copy = this.copyOf(flat, (make) => {
      make.attribute(0, flat.positions, 3);
      make.attribute(1, flat.colors, 3);
      make.indices(flat.indices);
      return { count: flat.indices.length, hasColors: true };
    });
    if (!copy || copy.count === 0) return;
    this.start(p, part, matrix, picture);
    gl.uniform4fv(p.uniforms['uColor'], [...part.color]);
    gl.bindVertexArray(copy.vao);
    // A little further away than it is: a line that lies on it would flicker through it.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    gl.drawElements(gl.TRIANGLES, copy.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  private drawPoints(p: Program, part: ScenePart, points: PointBlock, matrix: Mat4, picture: Picture): void {
    const gl = this.gl;
    const copy = this.copyOf(points, (make) => {
      make.attribute(0, points.positions, 3);
      if (points.colors) make.attribute(1, points.colors, 3);
      if (points.slots) make.attribute(2, points.slots, 1, false);
      return { count: Math.floor(points.positions.length / 3), hasColors: !!points.colors, hasSlots: !!points.slots };
    });
    if (!copy || copy.count === 0) return;
    this.start(p, part, matrix, picture);
    gl.uniform1f(p.uniforms['uSize'], picture.pointSize);
    gl.bindVertexArray(copy.vao);
    if (!copy.hasColors) gl.vertexAttrib3f(1, 0.85, 0.85, 0.85);
    if (!copy.hasSlots) gl.vertexAttrib1f(2, 0);
    const { moves } = part;
    gl.uniform1i(p.uniforms['uMoved'], moves ? 1 : 0);
    if (!moves) {
      gl.drawArrays(gl.POINTS, 0, copy.count);
      return;
    }
    // The points of a slot stand together, so a draw of MOVES_A_DRAW slots is one run of them.
    const slots = moves.length / MOVE_NUMBERS;
    for (let from = 0; from < slots; from += MOVES_A_DRAW) {
      const to = Math.min(slots, from + MOVES_A_DRAW);
      const first = from === 0 ? 0 : firstOfSlot(points.slots, from, copy.count);
      const end = to === slots ? copy.count : firstOfSlot(points.slots, to, copy.count);
      if (end <= first) continue;
      gl.uniform1i(p.uniforms['uSlotFrom'], from);
      gl.uniform4fv(p.uniforms['uMoves'], moves.subarray(from * MOVE_NUMBERS, to * MOVE_NUMBERS));
      gl.drawArrays(gl.POINTS, first, end - first);
    }
  }

  private copyOf(data: object, fill: (make: CopyMaker) => { count: number; hasColors: boolean; hasSlots?: boolean }): Copy | null {
    const have = this.copies.get(data);
    if (have) {
      have.used = this.picture;
      return have;
    }
    const gl = this.gl;
    const vao = gl.createVertexArray();
    if (!vao) return null;
    gl.bindVertexArray(vao);
    const buffers: WebGLBuffer[] = [];
    let bytes = 0;
    const upload = (kind: GLenum, content: ArrayBufferView): void => {
      const buffer = gl.createBuffer();
      if (!buffer) return;
      buffers.push(buffer);
      bytes += content.byteLength;
      gl.bindBuffer(kind, buffer);
      gl.bufferData(kind, content, gl.STATIC_DRAW);
    };
    const made = fill({
      attribute: (location, content, size, normalized = true) => {
        upload(gl.ARRAY_BUFFER, content);
        gl.enableVertexAttribArray(location);
        const type = content instanceof Uint8Array ? gl.UNSIGNED_BYTE : content instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.FLOAT;
        gl.vertexAttribPointer(location, size, type, type !== gl.FLOAT && normalized, 0, 0);
      },
      indices: (content) => upload(gl.ELEMENT_ARRAY_BUFFER, content),
    });
    gl.bindVertexArray(null);
    const copy: Copy = { ...made, vao, buffers, bytes, used: this.picture };
    this.copies.set(data, copy);
    this.bytes += bytes;
    return copy;
  }

  private freeOldest(): void {
    if (this.bytes <= KEPT_BYTES) return;
    const unused = [...this.copies].filter(([, copy]) => copy.used < this.picture).sort(([, a], [, b]) => a.used - b.used);
    for (const [data] of unused) {
      if (this.bytes <= KEPT_BYTES) return;
      this.forget(data);
    }
  }

  private compile(vs: string, fs: string, uniforms: string[]): Program {
    const gl = this.gl;
    const make = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type);
      if (!s) throw new Error('No shader could be created.');
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Shader compile failed.');
      return s;
    };
    const program = gl.createProgram();
    if (!program) throw new Error('No program could be created.');
    const v = make(gl.VERTEX_SHADER, vs);
    const f = make(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(program, v);
    gl.attachShader(program, f);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Link failed.');
    gl.deleteShader(v);
    gl.deleteShader(f);
    const locations: Record<string, WebGLUniformLocation | null> = {};
    for (const u of uniforms) locations[u] = gl.getUniformLocation(program, u);
    return { program, uniforms: locations };
  }
}

interface CopyMaker {
  /** Whole numbers come to the shader as 0..1 unless `normalized` is false. */
  attribute(location: number, content: Float32Array | Uint8Array | Uint16Array, size: number, normalized?: boolean): void;
  indices(content: Uint32Array): void;
}

/** The light comes from the look's upper left, a little in front. */
function lightOf({ right, up, forward }: Look): Vec3 {
  return vec3Normalize(vec3Add(vec3Add(vec3Scale(right, -0.5), vec3Scale(up, 0.6)), vec3Scale(forward, -0.7)));
}
