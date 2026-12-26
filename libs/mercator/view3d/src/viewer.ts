import { type OrbitCamera, type ViewName, createCamera, facingCamera, fitCamera, viewCamera } from './camera';
import { type ControlHost, Controls, type Held } from './controls';
import type { CutPlane } from './cut';
import type { HeightRange } from './height-colors';
import { clipRange, depthOf, lookOfOrbit, pixelSize, rayThrough, type Look } from './look';
import { type Bounds3, type Rgba, type Vec3, unionBounds, vec3Add, vec3Dot, vec3Normalize, vec3Scale, vec3Sub } from './math';
import { Renderer3D } from './renderer';
import { nearestOnLine } from './ray';
import { type RayHit, SceneNode, type SurfacePoint, forgetBounds, raycast } from './scene';
import { NodeSource, rayOnParts, type SceneAsk, type SceneSource } from './source';

// The 3D window (docs/mercator_pcb_PRD.md §5.10 T1): a canvas with its context, the orbit camera, the mouse and the finger, and a
// frame when something changed. What it shows is drawn by the renderer, which other pictures use as well
// (docs/mercator_3d_views_PRD.md D3).

export interface ViewerOptions {
  background?: Rgba;
  controls?: boolean;
  /** Asked what a press on the scene takes hold of, to move it instead of turning the view; null turns the view. */
  grab?: (hit: RayHit) => Drag | null;
  /** A node of the scene whose meshes a press finds first, also when something stands before them: what is there to be taken hold of. */
  handles?: SceneNode;
  /** The user turned, panned or zoomed. */
  moved?: () => void;
  /** Before every frame, with the look it is drawn from and its height in CSS pixels: for what keeps its size on the screen. */
  beforeDraw?: (look: Look, height: number) => void;
}

/** Something that follows the pointer, from where it was taken hold of. */
export interface Drag {
  /** Over which plane: the level (the default), or the one that faces the eye, on which it can go up and down as well. Or along a line, of length 1. */
  readonly over?: 'level' | 'facing' | { readonly along: Vec3 };
  to(point: Vec3): void;
  end(): void;
}

export interface ViewRay {
  readonly origin: Vec3;
  readonly direction: Vec3;
}

export class Viewer3D {
  readonly root = new SceneNode();
  /** The orbit camera; the controls change it, and `fit`, `setView` and `projection` too. */
  camera: OrbitCamera = createCamera();
  /** What is taken away from the scene; `render` shows a change. */
  cut: readonly CutPlane[] = [];
  /** While there is one, a press that doesn't move tells it what it was on and which ray it went along, and takes hold of nothing. */
  tapped: ((on: SurfacePoint | null, ray: ViewRay) => void) | null = null;
  /** The size of a point in pixels, and the most points in a frame. */
  pointSize = 2;
  points = 2_000_000;
  /** Shows the heights between these two in colour, of what has heights to show; `render` shows a change. */
  heights: HeightRange | null = null;

  private readonly gl: WebGL2RenderingContext;
  private readonly background: Rgba;
  private readonly controls: Controls | null;
  private readonly grab: ViewerOptions['grab'];
  private readonly handles: SceneNode | null;
  private readonly moved: ViewerOptions['moved'];
  private readonly beforeDraw: ViewerOptions['beforeDraw'];
  private readonly nodes = new NodeSource(this.root);
  /** What is shown beside the nodes, each with how to stop listening to it. */
  private readonly sources = new Map<SceneSource, () => void>();
  /** Null while the context is lost. */
  private renderer: Renderer3D | null;
  private frame = 0;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: ViewerOptions = {},
  ) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, stencil: true });
    if (!gl) throw new Error('WebGL2 is not available.');
    this.gl = gl;
    this.background = options.background ?? [0.12, 0.13, 0.15, 1];
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.renderer = new Renderer3D(gl);
    this.grab = options.grab;
    this.handles = options.handles ?? null;
    this.moved = options.moved;
    this.beforeDraw = options.beforeDraw;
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

  /** Shows a source beside the nodes; what it reads later is drawn when it is there. */
  addSource(source: SceneSource): void {
    if (!this.sources.has(source)) this.sources.set(source, source.arrived(() => this.render()));
    this.render();
  }

  removeSource(source: SceneSource): void {
    this.sources.get(source)?.();
    this.sources.delete(source);
    this.render();
  }

  setView(view: ViewName): void {
    this.camera = viewCamera(this.camera, view);
    this.render();
  }

  /** Straight at a plane, from the side that its normal points to. */
  face(normal: Vec3): void {
    this.camera = facingCamera(this.camera, normal);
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
    const visit = (n: SceneNode): void => {
      for (const data of [n.mesh?.positions, n.lines]) if (data) forgetBounds(data);
      for (const data of [n.mesh, n.lines]) if (data) this.renderer?.forget(data);
      n.children.forEach(visit);
    };
    visit(node ?? this.root);
    // Whole scene: also what was removed since.
    if (!node) this.renderer?.forgetAll();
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
    for (const stop of this.sources.values()) stop();
    this.sources.clear();
    this.renderer?.dispose();
    this.renderer = null;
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
        self.moved?.();
      },
      invalidate: () => this.render(),
      pick: (x, y) => this.surface(x, y)?.point ?? null,
      hold: (x, y) => (this.tapped === null ? this.hold(x, y) : null),
      tap: (x, y) => this.tapped?.(this.surface(x, y), this.rayAt(x, y)),
    };
  }

  /** Into the scene, from a place in the canvas, in its CSS pixels. */
  rayAt(x: number, y: number): ViewRay {
    const r = this.canvas.getBoundingClientRect();
    const look = lookOfOrbit(this.camera);
    const { near } = clipRange(look, this.sceneBounds());
    return rayThrough(look, this.aspect(), (x / Math.max(1, r.width)) * 2 - 1, 1 - (y / Math.max(1, r.height)) * 2, near);
  }

  private hit(x: number, y: number): RayHit | null {
    const ray = this.rayAt(x, y);
    return raycast(this.root, ray.origin, ray.direction, this.cut);
  }

  /** What is seen at a pixel, also of what isn't made of nodes. */
  private surface(x: number, y: number): SurfacePoint | null {
    const { origin, direction } = this.rayAt(x, y);
    const ask = this.ask();
    const { look } = ask;
    const across = (depth: number): number => pixelSize(look, this.canvas.clientHeight, depth);
    const [start, slope] = [depthOf(look, origin), vec3Dot(vec3Normalize(direction), look.forward)];
    const pixel = { start: across(start), per: across(start + slope) - across(start) };
    const hits = [this.hit(x, y), ...[...this.sources.keys()].map((source) => rayOnParts(source.ask(ask).parts, origin, direction, this.cut, pixel))];
    return hits.reduce<SurfacePoint | null>((best, hit) => (hit !== null && (best === null || hit.distance < best.distance) ? hit : best), null);
  }

  private hold(x: number, y: number): Held | null {
    if (this.grab === undefined) return null;
    const from = this.rayAt(x, y);
    const hit = (this.handles?.visible ? raycast(this.handles, from.origin, from.direction) : null) ?? raycast(this.root, from.origin, from.direction, this.cut);
    const drag = hit === null ? null : this.grab(hit);
    if (hit === null || drag === null) return null;
    const { over } = drag;
    if (typeof over === 'object') {
      return {
        to: (toX, toY) => {
          const ray = this.rayAt(toX, toY);
          const point = nearestOnLine(hit.point, over.along, ray.origin, ray.direction);
          if (point !== null) drag.to(point);
        },
        end: () => drag.end(),
      };
    }
    const normal: Vec3 = over === 'facing' ? lookOfOrbit(this.camera).forward : [0, 0, 1];
    return {
      to: (toX, toY) => {
        const ray = this.rayAt(toX, toY);
        const slope = vec3Dot(ray.direction, normal);
        // A look along the plane meets it nowhere, or behind the eye.
        const far = Math.abs(slope) < 1e-3 ? -1 : vec3Dot(vec3Sub(hit.point, ray.origin), normal) / slope;
        if (far > 0) drag.to(vec3Add(ray.origin, vec3Scale(ray.direction, far)));
      },
      end: () => drag.end(),
    };
  }

  // ---- the frame ----

  private aspect(): number {
    return this.canvas.width / Math.max(1, this.canvas.height);
  }

  private sceneBounds(): Bounds3 | null {
    let b = this.nodes.bounds();
    for (const source of this.sources.keys()) b = unionBounds(b, source.bounds());
    return b;
  }

  private ask(): SceneAsk {
    const { width, height } = this.canvas;
    return { look: lookOfOrbit(this.camera), width, height, cut: this.cut, points: this.points, spacing: this.pointSize };
  }

  private draw(): void {
    if (this.disposed || !this.renderer) return;
    const ask = this.ask();
    const { width, height } = ask;
    this.beforeDraw?.(ask.look, Math.max(1, this.canvas.clientHeight));
    this.renderer.draw(
      {
        ...ask,
        pointSize: this.pointSize,
        heights: this.heights,
        background: this.background,
        sources: [this.nodes, ...this.sources.keys()],
      },
      { framebuffer: null, width, height },
    );
  }

  private readonly onLost = (e: Event): void => {
    // Without this the browser never offers the context back.
    e.preventDefault();
    this.renderer = null;
  };

  private readonly onRestored = (): void => {
    if (this.disposed) return;
    this.renderer = new Renderer3D(this.gl);
    this.render();
  };
}
