import {
  type OrbitCamera,
  type ViewName,
  cameraAxes,
  cameraClip,
  cameraEye,
  cameraProjection,
  cameraView,
  createCamera,
  fitCamera,
  pixelRay,
  viewCamera,
} from './camera';
import { type ControlHost, Controls, type Held } from './controls';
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
import { type PointChunk, PointCloud, chunksToDraw } from './points';
import { type Drawable, type RayHit, SceneNode, forgetBounds, planDraw, raycast } from './scene';

// The WebGL2 viewer (docs/mercator_pcb_PRD.md §5.10 T1). This file is the thin GL part: it uploads what the scene holds, draws it
// in the order planDraw gives, and owns the canvas and its context. Everything that can be decided without GL (the camera, the
// order, the chunks to draw, the ray) lives in the pure files it calls.

const MESH_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormal;
out vec3 vNormal;
out vec4 vColor;
void main() {
  vNormal = uNormal * aNormal;
  vColor = aColor;
  gl_Position = uViewProj * uModel * vec4(aPos, 1.0);
}`;

const MESH_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec4 vColor;
uniform vec4 uColor;
uniform vec3 uLight;
uniform float uFlip;
out vec4 outColor;
void main() {
  // Two-sided: a face seen from behind is lit by its reversed normal. uFlip is -1 for a mirrored node, whose faces wind the other way.
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0) * uFlip;
  float diffuse = max(dot(n, uLight), 0.0);
  vec4 c = uColor * vColor;
  outColor = vec4(c.rgb * (0.35 + 0.65 * diffuse), c.a);
}`;

const LINE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uMvp;
void main() { gl_Position = uMvp * vec4(aPos, 1.0); }`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }`;

const POINT_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aColor;
uniform mat4 uViewProj;
uniform float uSize;
out vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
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

interface Gpu {
  readonly source: object;
  readonly vao: WebGLVertexArrayObject;
  readonly buffers: WebGLBuffer[];
  readonly count: number;
  readonly hasColors: boolean;
}

export interface ViewerOptions {
  background?: Rgba;
  controls?: boolean;
  /** Asked what a press on the scene takes hold of, to move it instead of turning the view; null turns the view. */
  grab?: (hit: RayHit) => Drag | null;
}

/** Something that follows the pointer over the level where it was taken hold of. */
export interface Drag {
  to(point: Vec3): void;
  end(): void;
}

export class Viewer3D {
  readonly root = new SceneNode();
  readonly points: PointCloud[] = [];
  /** The orbit camera; the controls change it, and `fit`, `setView` and `projection` too. */
  camera: OrbitCamera = createCamera();

  private readonly gl: WebGL2RenderingContext;
  private readonly background: Rgba;
  private readonly controls: Controls | null;
  private readonly grab: ViewerOptions['grab'];
  private programs: { mesh: Program; line: Program; point: Program } | null = null;
  private meshGpu = new Map<SceneNode, Gpu>();
  private lineGpu = new Map<SceneNode, Gpu>();
  private pointGpu = new Map<PointChunk, Gpu>();
  private frame = 0;
  private lost = false;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: ViewerOptions = {},
  ) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL2 is not available.');
    this.gl = gl;
    this.background = options.background ?? [0.12, 0.13, 0.15, 1];
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.programs = this.createPrograms();
    this.grab = options.grab;
    this.controls = options.controls === false ? null : new Controls(this.host());
    this.resize();
  }

  get projection(): 'perspective' | 'orthographic' {
    return this.camera.orthographic ? 'orthographic' : 'perspective';
  }

  set projection(value: 'perspective' | 'orthographic') {
    this.camera = { ...this.camera, orthographic: value === 'orthographic' };
    this.render();
  }

  addPoints(cloud: PointCloud): void {
    if (!this.points.includes(cloud)) this.points.push(cloud);
    this.render();
  }

  removePoints(cloud: PointCloud): void {
    const i = this.points.indexOf(cloud);
    if (i >= 0) this.points.splice(i, 1);
    this.render();
  }

  setView(view: ViewName): void {
    this.camera = viewCamera(this.camera, view);
    this.render();
  }

  /** Frames the bounds (the whole scene when omitted), keeping the viewing angles. */
  fit(bounds?: Bounds3): void {
    const b = bounds ?? this.sceneBounds();
    if (!b) return;
    this.camera = fitCamera(this.camera, b, this.aspect());
    this.render();
  }

  /** The meshes of a node (or of the whole scene) changed: their GPU copies are dropped and made again at the next frame. */
  changed(node?: SceneNode): void {
    const subtree: SceneNode[] = [];
    const collect = (n: SceneNode): void => {
      subtree.push(n);
      n.children.forEach(collect);
    };
    collect(node ?? this.root);
    for (const n of subtree) {
      if (n.mesh) forgetBounds(n.mesh.positions);
      if (n.lines) forgetBounds(n.lines);
      this.dropNode(n);
    }
    if (!node) {
      // Whole scene: also forget the nodes that were removed since.
      const live = new Set<SceneNode>(subtree);
      for (const n of [...this.meshGpu.keys(), ...this.lineGpu.keys()]) if (!live.has(n)) this.dropNode(n);
      for (const g of this.pointGpu.values()) this.freeGpu(g);
      this.pointGpu.clear();
    }
    this.render();
  }

  /** Draws on the next animation frame, once however often it is asked. */
  render(): void {
    if (this.frame || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  /** After the canvas's CSS size changed: the drawing buffer follows it, at the device's pixel ratio. */
  resize(): void {
    const ratio = (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.render();
  }

  /** The picture as an image: it renders and reads the canvas in the same task, when the buffer still holds the frame. */
  toBlob(type = 'image/png'): Promise<Blob> {
    this.draw();
    return new Promise((resolve, reject) => {
      this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The canvas gave no image.'))), type);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.controls?.dispose();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.freeAll();
    if (this.programs && !this.lost) {
      for (const p of Object.values(this.programs)) this.gl.deleteProgram(p.program);
    }
    this.programs = null;
  }

  // ---- the controls' view of the viewer ----

  private host(): ControlHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      canvas: this.canvas,
      get camera() {
        return self.camera;
      },
      set camera(c: OrbitCamera) {
        self.camera = c;
      },
      invalidate: () => this.render(),
      pick: (x, y) => this.hit(x, y)?.point ?? null,
      hold: (x, y) => this.hold(x, y),
    };
  }

  private ray(x: number, y: number): { origin: Vec3; direction: Vec3 } | null {
    const r = this.canvas.getBoundingClientRect();
    const ndcX = (x / Math.max(1, r.width)) * 2 - 1;
    const ndcY = 1 - (y / Math.max(1, r.height)) * 2;
    return pixelRay(this.viewProjection(this.sceneBounds()), ndcX, ndcY);
  }

  private hit(x: number, y: number): RayHit | null {
    const ray = this.ray(x, y);
    return ray && raycast(this.root, ray.origin, ray.direction);
  }

  private hold(x: number, y: number): Held | null {
    const hit = this.grab === undefined ? null : this.hit(x, y);
    const drag = hit === null ? null : (this.grab?.(hit) ?? null);
    if (hit === null || drag === null) return null;
    const level = hit.point[2];
    return {
      to: (toX, toY) => {
        const ray = this.ray(toX, toY);
        // A look along the level meets it nowhere, or behind the eye.
        const far = ray === null || Math.abs(ray.direction[2]) < 1e-3 ? -1 : (level - ray.origin[2]) / ray.direction[2];
        if (ray !== null && far > 0) drag.to(vec3Add(ray.origin, vec3Scale(ray.direction, far)));
      },
      end: () => drag.end(),
    };
  }

  // ---- the frame ----

  private aspect(): number {
    return this.canvas.width / Math.max(1, this.canvas.height);
  }

  private sceneBounds(): Bounds3 | null {
    let b = this.root.worldBounds();
    for (const p of this.points) b = unionBounds(b, p.bounds());
    return b;
  }

  private viewProjection(bounds: Bounds3 | null): Mat4 {
    const { near, far } = cameraClip(this.camera, bounds);
    return mat4Multiply(cameraProjection(this.camera, this.aspect(), near, far), cameraView(this.camera));
  }

  private draw(): void {
    const { gl, programs } = this;
    if (this.disposed || this.lost || !programs) return;
    const eye = cameraEye(this.camera);
    const plan = planDraw(this.root, eye);
    let bounds = plan.bounds;
    for (const p of this.points) bounds = unionBounds(bounds, p.bounds());
    const viewProj = this.viewProjection(bounds);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(this.background[0], this.background[1], this.background[2], this.background[3]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const { right, up, forward } = cameraAxes(this.camera);
    // The light comes from the camera's upper left, a little in front.
    const light = vec3Normalize(vec3Add(vec3Add(vec3Scale(right, -0.5), vec3Scale(up, 0.6)), vec3Scale(forward, -0.7)));

    const drawNode = (d: Drawable): void => {
      if (d.node.mesh) this.drawMesh(programs.mesh, d, viewProj, light);
      if (d.node.lines) this.drawLines(programs.line, d, viewProj);
    };
    for (const d of plan.opaque) drawNode(d);

    if (plan.transparent.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      for (const d of plan.transparent) drawNode(d);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    for (const cloud of this.points) this.drawPoints(programs.point, cloud, viewProj, eye);
    gl.bindVertexArray(null);
  }

  private drawMesh(p: Program, d: Drawable, viewProj: Mat4, light: Vec3): void {
    const gl = this.gl;
    const mesh = d.node.mesh as MeshData;
    const gpu = this.meshFor(d.node, mesh);
    if (!gpu || gpu.count === 0) return;
    gl.useProgram(p.program);
    gl.uniformMatrix4fv(p.uniforms['uModel'], false, Float32Array.from(d.world));
    gl.uniformMatrix4fv(p.uniforms['uViewProj'], false, Float32Array.from(viewProj));
    const inv = mat4Invert(d.world);
    // The normal matrix is the inverse's transpose: its columns are the inverse's rows.
    const n = inv
      ? [inv[0], inv[4], inv[8], inv[1], inv[5], inv[9], inv[2], inv[6], inv[10]]
      : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    gl.uniformMatrix3fv(p.uniforms['uNormal'], false, n);
    gl.uniform4fv(p.uniforms['uColor'], [...d.node.color]);
    gl.uniform3fv(p.uniforms['uLight'], light);
    gl.uniform1f(p.uniforms['uFlip'], mat4Determinant3(d.world) < 0 ? -1 : 1);
    gl.bindVertexArray(gpu.vao);
    if (!gpu.hasColors) gl.vertexAttrib4f(2, 1, 1, 1, 1);
    gl.drawElements(gl.TRIANGLES, gpu.count, gl.UNSIGNED_INT, 0);
  }

  private drawLines(p: Program, d: Drawable, viewProj: Mat4): void {
    const gl = this.gl;
    const gpu = this.linesFor(d.node, d.node.lines as Float32Array);
    if (!gpu || gpu.count === 0) return;
    gl.useProgram(p.program);
    gl.uniformMatrix4fv(p.uniforms['uMvp'], false, Float32Array.from(mat4Multiply(viewProj, d.world)));
    gl.uniform4fv(p.uniforms['uColor'], [...d.node.color]);
    gl.bindVertexArray(gpu.vao);
    gl.drawArrays(gl.LINES, 0, gpu.count);
  }

  private drawPoints(p: Program, cloud: PointCloud, viewProj: Mat4, eye: Vec3): void {
    const gl = this.gl;
    gl.useProgram(p.program);
    gl.uniformMatrix4fv(p.uniforms['uViewProj'], false, Float32Array.from(viewProj));
    gl.uniform1f(p.uniforms['uSize'], cloud.pointSize);
    for (const chunk of chunksToDraw(cloud.chunks, viewProj, eye, cloud.budget)) {
      const gpu = this.chunkFor(chunk);
      if (!gpu) continue;
      gl.bindVertexArray(gpu.vao);
      if (!gpu.hasColors) gl.vertexAttrib3f(1, 0.85, 0.85, 0.85);
      gl.drawArrays(gl.POINTS, 0, gpu.count);
    }
  }

  // ---- GPU copies ----

  private meshFor(node: SceneNode, mesh: MeshData): Gpu | null {
    const have = this.meshGpu.get(node);
    if (have && have.source === mesh) return have;
    if (have) this.freeGpu(have);
    const gl = this.gl;
    const vao = gl.createVertexArray();
    if (!vao) return null;
    gl.bindVertexArray(vao);
    const buffers: WebGLBuffer[] = [];
    const attribute = (loc: number, data: ArrayBufferView, size: number): void => {
      const b = gl.createBuffer();
      if (!b) return;
      buffers.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    attribute(0, mesh.positions, 3);
    attribute(1, mesh.normals, 3);
    if (mesh.colors) attribute(2, mesh.colors, 4);
    const ib = gl.createBuffer();
    if (ib) {
      buffers.push(ib);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    }
    gl.bindVertexArray(null);
    const gpu: Gpu = { source: mesh, vao, buffers, count: mesh.indices.length, hasColors: !!mesh.colors };
    this.meshGpu.set(node, gpu);
    return gpu;
  }

  private linesFor(node: SceneNode, lines: Float32Array): Gpu | null {
    const have = this.lineGpu.get(node);
    if (have && have.source === lines) return have;
    if (have) this.freeGpu(have);
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    if (!vao || !buf) return null;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    const gpu: Gpu = { source: lines, vao, buffers: [buf], count: Math.floor(lines.length / 3), hasColors: false };
    this.lineGpu.set(node, gpu);
    return gpu;
  }

  private chunkFor(chunk: PointChunk): Gpu | null {
    const have = this.pointGpu.get(chunk);
    if (have) return have;
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const pb = gl.createBuffer();
    if (!vao || !pb) return null;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, chunk.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const buffers = [pb];
    if (chunk.colors) {
      const cb = gl.createBuffer();
      if (cb) {
        buffers.push(cb);
        gl.bindBuffer(gl.ARRAY_BUFFER, cb);
        gl.bufferData(gl.ARRAY_BUFFER, chunk.colors, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
      }
    }
    gl.bindVertexArray(null);
    const gpu: Gpu = { source: chunk, vao, buffers, count: Math.floor(chunk.positions.length / 3), hasColors: !!chunk.colors };
    this.pointGpu.set(chunk, gpu);
    return gpu;
  }

  private freeGpu(g: Gpu): void {
    if (this.lost) return;
    this.gl.deleteVertexArray(g.vao);
    for (const b of g.buffers) this.gl.deleteBuffer(b);
  }

  private dropNode(n: SceneNode): void {
    const m = this.meshGpu.get(n);
    if (m) this.freeGpu(m);
    this.meshGpu.delete(n);
    const l = this.lineGpu.get(n);
    if (l) this.freeGpu(l);
    this.lineGpu.delete(n);
  }

  private freeAll(): void {
    for (const g of [...this.meshGpu.values(), ...this.lineGpu.values(), ...this.pointGpu.values()]) this.freeGpu(g);
    this.meshGpu.clear();
    this.lineGpu.clear();
    this.pointGpu.clear();
  }

  // ---- programs and the context's life ----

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

  private createPrograms(): { mesh: Program; line: Program; point: Program } {
    return {
      mesh: this.compile(MESH_VS, MESH_FS, ['uModel', 'uViewProj', 'uNormal', 'uColor', 'uLight', 'uFlip']),
      line: this.compile(LINE_VS, LINE_FS, ['uMvp', 'uColor']),
      point: this.compile(POINT_VS, POINT_FS, ['uViewProj', 'uSize']),
    };
  }

  private readonly onLost = (e: Event): void => {
    // Without this the browser never offers the context back.
    e.preventDefault();
    this.lost = true;
    this.meshGpu.clear();
    this.lineGpu.clear();
    this.pointGpu.clear();
    this.programs = null;
  };

  private readonly onRestored = (): void => {
    if (this.disposed) return;
    this.lost = false;
    this.programs = this.createPrograms();
    this.render();
  };
}
