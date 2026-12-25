import { DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import {
  boundsCenter,
  cameraAxes,
  cameraAfterWindow,
  cameraFromWindow,
  cutOnSurface,
  cutPlanes,
  fitCamera,
  frameInWindow,
  lookOfCamera,
  mat4Translate,
  movedCamera,
  openBodies,
  SceneNode,
  stretchedCut,
  stripBounds,
  stripBox,
  stripFrame,
  stripOf,
  TiledCloud,
  unionBounds,
  vec3Add,
  vec3Dot,
  vec3Scale,
  vec3Sub,
  Viewer3D,
  windowThrough,
  writeGlb,
  type Bounds3,
  type Cut,
  type CutPlane,
  type Drag,
  type HeightRange,
  type Look,
  type PlacedCamera,
  type RayHit,
  type SceneSource,
  type SurfacePoint,
  type Vec3,
  type ViewName,
  type ViewRay,
  type WindowFrame,
} from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { cameraMark, SHORT, type CameraMark } from '../cameras/camera-marks';
import { boundsWithCameras, cameraNames, MOST_NAMES, nearestNamed, type CameraName } from '../cameras/camera-names';
import { pictureOf, pngOf } from '../cameras/camera-pictures';
import { CameraToolsComponent } from '../cameras/camera-tools.component';
import { ViewToolsComponent } from '../cameras/view-tools.component';
import { keptOf, placedOf, type SceneCameras, type SceneView, type WindowBefore, type WindowMemory } from '../cameras/scene-cameras';
import { cutMark, type CutMark } from '../cuts/cut-marks';
import { CutToolsComponent, type MiddlePlane } from '../cuts/cut-tools.component';
import { cutOf, keptCut, MILLIMETRES, NO_CUTS, rememberCuts, rememberedCuts, SceneCuts, type SceneMeasure, type WindowCuts } from '../cuts/scene-cuts';
import { ownerOf, seesSection } from '../cuts/scene-sections';
import { downloadFile } from '../images/image-export-delivery';
import { SceneMarks, type MarksPart } from './scene-marks';
import { CAMERA_FRAMES, type CameraScene, type ImageCamera, type ImageView, type SceneSection } from '../images/image-setup';

/** The views the stage offers, in its row of buttons, with their names. */
export const STAGE3D_VIEWS: readonly { readonly view: ViewName; readonly key: string }[] = [
  { view: 'iso', key: 'app.pcbBoard3dViewIso' },
  { view: 'top', key: 'app.pcbBoard3dViewTop' },
  { view: 'bottom', key: 'app.pcbBoard3dViewBottom' },
  { view: 'front', key: 'app.pcbBoard3dViewFront' },
  { view: 'back', key: 'app.pcbBoard3dViewBack' },
  { view: 'left', key: 'app.pcbBoard3dViewLeft' },
  { view: 'right', key: 'app.pcbBoard3dViewRight' },
];

/** A name in the picture that is pressed (D35): a camera, a cut of the window by its place in the list, or a section that doesn't cut it now. */
type MarkedThing =
  | { readonly kind: 'camera'; readonly camera: ImageCamera }
  | { readonly kind: 'cut'; readonly at: number; readonly section: SceneSection | null }
  | { readonly kind: 'section'; readonly section: SceneSection };

interface MarkName extends CameraName {
  readonly kind: MarkedThing['kind'];
  readonly bright: boolean;
}

/** How thick a strip begins, in millimetres (D43), and how high above the lowest a level one is: through doors and windows, as a floor plan. */
const STRIP = 60;
const PLAN_HEIGHT = 1000;
const LINE_COLOR = [0.6, 0.9, 0.35, 1] as const;

/** Which way the planes through the middle face: what lies before them, seen from the first view, goes. */
const MIDDLE_NORMALS: Readonly<Record<MiddlePlane, Vec3>> = { level: [0, 0, 1], front: [0, -1, 0], side: [1, 0, 0] };

/**
 * Something in 3D (docs/mercator_pcb_PRD.md §5.10 T7, docs/mercator_multi_board_PRD.md §8.4): turned with the mouse or a finger (orbit, pan, zoom), seen from the
 * named views, over the whole screen, and kept as a PNG or a `.glb`. A board's window, an enclosure's and a project's page show themselves on it,
 * with their own notes over the picture and their own switches under it.
 *
 * With `cameras`, a camera can be placed where the window looks from (docs/mercator_3d_views_PRD.md D7). While one is looked through, everything
 * outside its frame is darkened, and turning, zooming and switching things off change the camera.
 *
 * It can be cut open (D34): by planes, slices and boxes, which belong to the window, or to the camera that is looked through.
 */
@Component({
  selector: 'app-stage3d',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, CameraToolsComponent, CutToolsComponent, SparkIconComponent, TranslateKeyPipe, ViewToolsComponent],
  templateUrl: './stage3d.component.html',
  styleUrl: './stage3d.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Stage3dComponent {
  /** What is shown: the views frame it, and the `.glb` is of it. */
  readonly scene = input.required<SceneNode>();
  /** What is shown round it, and belongs to neither. */
  readonly beside = input<SceneNode | null>(null);
  /** What is framed with the scene while it is visible: nodes of `beside`. */
  readonly framing = input<readonly SceneNode[]>([]);
  /** What is shown and framed with the scene, and isn't made of nodes: it is read as it is looked at. It is not in the `.glb`. */
  readonly sources = input<readonly SceneSource[]>([]);
  /** Shows the heights between these two in colour, of the sources that have heights to show. */
  readonly heights = input<HeightRange | null>(null);
  /** Whether the scene can be kept as a `.glb`. */
  readonly keepsGlb = input(true);
  /** Whether there is something to see: it is framed the first time there is, and can be kept only then. */
  readonly ready = input(false);
  /** The name of the picture, for who can't see it. */
  readonly label = input.required<string>();
  /** The files' name, without an extension. */
  readonly fileName = input.required<string>();
  /** Asked what a press takes hold of, to move it instead of turning the view. */
  readonly grab = input<((hit: RayHit) => Drag | null) | null>(null);
  /** The cameras of what this belongs to, and what the window shows as they keep it. */
  readonly cameras = input<SceneCameras | null>(null);
  readonly view = input<SceneView | null>(null);
  /** What the places and the sizes of cuts are shown in. */
  readonly measure = input<SceneMeasure>(MILLIMETRES);
  /** How many times larger than they are the scene shows its heights. */
  readonly stretch = input(1);
  /** What the browser keeps this window's cuts by; null: it doesn't. */
  readonly remembers = input<string | null>(null);
  /** The browser has no WebGL2: there is no picture. */
  readonly unsupported = output();

  protected readonly colors = Color;
  protected readonly views = STAGE3D_VIEWS;
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly whole = viewChild.required<ElementRef<HTMLElement>>('whole');
  private readonly document = inject(DOCUMENT);
  /**
   * Full screen (PCB followups PRD D10): the stage, tools and all, through the browser's Fullscreen API. Hidden where there is
   * none (iPhone Safari has it for video only).
   */
  protected readonly fullScreenAvailable = this.document.fullscreenEnabled === true;
  /** Kept from the browser's event, since Esc leaves it without the button. */
  protected readonly fullScreen = signal(false);
  protected readonly orthographic = signal(false);
  protected readonly blind = signal(false);
  private readonly language = inject(SparkLanguageService);
  /** The cameras that this window can show, and the one that is looked through. */
  protected readonly listed = computed(() => (this.cameras()?.all() ?? []).filter(({ scene }) => this.view()?.sees(scene) === true));
  protected readonly through = computed(() => this.listed().find(({ id }) => id === this.cameras()?.through()?.id) ?? null);
  /** The cameras are listed under the picture, and seen in it with blocks that move them. */
  protected readonly camerasOpen = signal(false);
  /** The layer of marks (D35): whether cameras and sections are seen from outside. */
  protected readonly marksShown = inject(SceneMarks);
  /** Their names in the picture. They are made again for every frame, and mostly the same. */
  protected readonly names = signal<readonly MarkName[]>([], { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  /** Where the picture of the camera that is looked through lies in the window. */
  protected readonly frame = signal<WindowFrame | null>(null);
  /** What the user takes hold of. It is never cut, and never in an image. */
  private readonly handles = Object.assign(new SceneNode(), { uncut: true });
  private readonly marks = this.handles.add(new SceneNode());
  protected readonly cuts = new SceneCuts();
  /** The sections whose numbers this window has. */
  protected readonly sections = computed<readonly SceneSection[]>(() => {
    const scene = this.view()?.scene();
    return scene === undefined ? [] : (this.cameras()?.sections.all() ?? []).filter((section) => seesSection(section, scene));
  });
  /** There is a point cloud to take a strip of, and no camera whose picture would be turned for it. */
  protected readonly strips = computed(() => this.through() === null && this.sources().some((source) => source instanceof TiledCloud));
  /** The line of a strip while it is drawn. */
  private readonly line = this.handles.add(Object.assign(new SceneNode(), { inFront: true, color: LINE_COLOR }));
  /** What is cut and can't be filled, because it isn't closed. */
  protected readonly unfilled = signal<readonly string[]>([]);
  private readonly cutMarks = this.handles.add(new SceneNode());
  private cutMark: CutMark | null = null;
  private markedCuts: { readonly id: string; readonly name: string; readonly thing: MarkedThing; readonly bright: boolean; readonly kept: boolean; readonly mark: CutMark }[] = [];
  /** The user asked for everything, marks too. */
  private withMarks = false;
  /** While a cut is dragged, only the picture and its numbers follow. */
  private dragging = false;
  private marked: { readonly camera: ImageCamera; readonly mark: CameraMark }[] = [];
  /** Half a side of the blocks that a camera or a cut is moved by, in pixels: more for a finger. */
  private readonly handleSize = this.document.defaultView?.matchMedia?.('(pointer: coarse)').matches === true ? 14 : 7;
  /** How the window was before a camera was looked through. */
  private get before(): WindowBefore | null {
    return (this.view()?.memory?.() ?? this.own).before;
  }
  private set before(before: WindowBefore | null) {
    (this.view()?.memory?.() ?? this.own).before = before;
  }
  private readonly own: WindowMemory = { before: null };
  /** The window's other picture takes over: what is shown here isn't the window's own any more. */
  private over = false;
  /** The window was put back as it was, also when its scene arrives after that. */
  private restored = false;
  /** The camera whose cuts are shown: when it is changed, they follow, and another one brings its own. */
  private seen: string | null = null;
  /** What the window shows of the camera's scene: another one is the user's change. */
  private shown = '';
  private readonly drawing = signal(false);
  /** Null until the first frame, and when the browser has no WebGL2. */
  private viewer: Viewer3D | null = null;
  private sourced: readonly SceneSource[] = [];
  private framed = false;
  /** The user turned, panned or zoomed the view: a resize keeps their view rather than framing again. */
  private moved = false;

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      try {
        this.viewer = new Viewer3D(this.canvas().nativeElement, {
          background: [0.16, 0.17, 0.19, 1],
          grab: (hit) => this.takeCamera(hit) ?? this.takeCut(hit) ?? this.grab()?.(hit) ?? null,
          handles: this.handles,
          moved: () => this.placeThrough(),
          beforeDraw: (look, height) => {
            this.marked.forEach(({ mark }) => mark.sized(look, height, this.handleSize));
            this.cutMark?.sized(look, height, this.handleSize);
            this.nameMarks(look, height);
          },
        });
      } catch {
        this.blind.set(true);
        this.unsupported.emit();
        return;
      }
      // The dock resizes the window, and the notes under the picture take room from it: the drawing buffer follows the canvas's own box.
      // Until the user moves the view, it is framed again for the new size (the dock settles its panes after the first frame).
      const resize = new ResizeObserver(() => {
        this.viewer?.resize();
        if (this.through() !== null) {
          this.cameras()?.commit();
          this.lookThrough();
        } else if (this.framed && !this.moved) this.frameAll();
      });
      resize.observe(this.canvas().nativeElement);
      destroyed.onDestroy(() => resize.disconnect());
      const fullScreenChanged = () => this.fullScreen.set(this.document.fullscreenElement === this.whole().nativeElement);
      this.document.addEventListener('fullscreenchange', fullScreenChanged);
      destroyed.onDestroy(() => this.document.removeEventListener('fullscreenchange', fullScreenChanged));
      this.redraw();
      this.drawing.set(true);
    });
    destroyed.onDestroy(() => {
      this.cameras()?.commit();
      this.viewer?.dispose();
      this.viewer = null;
    });
  }

  private readonly followHeights = effect(() => {
    const heights = this.heights();
    if (!this.drawing() || this.viewer === null) return;
    this.viewer.heights = heights;
    this.viewer.render();
  });

  private readonly follow = effect(() => {
    this.scene();
    this.beside();
    this.sources();
    this.ready();
    untracked(() => this.redraw());
  });

  /** The scene, or one node of it, was made again. */
  redraw(node?: SceneNode): void {
    const viewer = this.viewer;
    if (viewer === null) return;
    const nodes = [this.scene(), this.beside(), this.handles];
    for (const shown of [...viewer.root.children]) if (!nodes.includes(shown)) viewer.root.remove(shown);
    // A stage that was here before this one can still hold them.
    for (const node of nodes) if (node !== null && node.parent !== viewer.root) viewer.root.add(node);
    const sources = this.sources();
    for (const source of this.sourced) if (!sources.includes(source)) viewer.removeSource(source);
    for (const source of sources) viewer.addSource(source);
    this.sourced = sources;
    viewer.changed(node);
    if (this.cuts.active().length > 0 && !this.dragging) this.settleCuts();
    else this.placeCutMarks(this.bounds());
    if (this.framed || !this.ready()) return;
    this.framed = true;
    if (this.through() !== null) return;
    if (this.restored) return this.reframe();
    viewer.setView('iso');
    this.frameAll();
  }

  /** Something of the scene was shown, hidden or moved. */
  render(): void {
    this.viewer?.render();
  }

  /** The whole scene in view, unless the user has a view of their own. */
  reframe(): void {
    if (this.framed && !this.moved && this.through() === null) this.frameAll();
  }

  /** Round what the window shows and cuts: one point far from the others of a cloud doesn't count. */
  private bounds(): Bounds3 | null {
    const boxes = [...[this.scene(), ...this.framing()].map((node) => node.worldBounds()), ...this.sources().map((source) => (source.main === undefined ? source.bounds() : source.main()))];
    return boxes.reduce<Bounds3 | null>((all, box) => unionBounds(all, box), null);
  }

  /** Everything in the window, or in the frame of the camera that is looked through: it steps back or comes nearer for that. */
  private frameAll(): void {
    const viewer = this.viewer;
    const [bounds, camera] = [this.bounds(), this.through()];
    if (viewer === null) return;
    if (camera === null) {
      const marks = this.withMarks ? [...this.marked.map(({ mark }) => mark.points), ...this.markedCuts.map(({ mark }) => mark.points)] : [];
      return viewer.fit(boundsWithCameras(bounds, marks) ?? undefined);
    }
    const placed = placedOf(camera);
    const { lens } = lookOfCamera(placed);
    if (bounds === null || lens.kind !== 'perspective') return;
    const fitted = fitCamera({ ...viewer.camera, fov: 2 * Math.atan(lens.tanHalf) }, bounds, camera.width / camera.height);
    this.showThrough(cameraAfterWindow(placed, fitted));
    this.placeThrough();
  }

  protected setView(name: ViewName): void {
    this.moved = false;
    this.withMarks = false;
    this.viewer?.setView(name);
    this.frameAll();
  }

  /** Everything, and the marks round it. */
  protected fit(): void {
    this.moved = false;
    this.withMarks = true;
    this.frameAll();
  }

  // ---- the cuts ----

  /** The window's own cuts, as it had them the last time. */
  private readonly recall = effect(() => {
    const name = this.remembers();
    untracked(() => {
      const cuts = name === null ? NO_CUTS : rememberedCuts(name);
      if (this.before === null) {
        this.cuts.show(cuts.cuts, cuts.off, cuts.sections);
        this.settleSections();
      }
      else if (!this.isElsewhere(this.before)) this.before = { ...this.before, cuts };
    });
  });

  /** A section was moved elsewhere, or by an undo, or is gone. */
  private readonly followSections = effect(() => {
    this.cameras()?.usable();
    this.cameras()?.sections.all();
    untracked(() => this.settleSections());
  });

  private settleSections(): void {
    const cameras = this.cameras();
    // Before they were read, none of them is gone. While one is dragged, the hand is right.
    if (cameras?.usable() === true && !this.dragging) this.cuts.settle(cameras.sections.all());
  }

  /** The chosen cut was moved by hand: the section that it is goes along, for who may change it. */
  protected keepMoved(): void {
    const [sections, id, cut] = [this.cameras()?.sections, this.cuts.section(), this.cuts.cut()];
    if (sections === undefined || id === null || cut === null) return;
    if (sections.editable()) sections.move(id, cut);
    else this.cuts.link(null);
  }

  /** The chosen cut gets a name. A camera has cuts of its own, so there it stays a loose one. */
  protected keepSection(): void {
    const [sections, scene, cut] = [this.cameras()?.sections, this.view()?.scene(), this.cuts.cut()];
    if (sections === undefined || scene === undefined || cut === null) return;
    const id = sections.add(cut, ownerOf(scene));
    if (id !== null && this.through() === null) this.cuts.link(id);
  }

  /** The window is cut by a section, or no longer. A camera gets a copy. */
  protected useSection(section: SceneSection): void {
    if (this.cuts.sections().includes(section.id)) this.cuts.leave(section.id);
    else this.cuts.add(cutOf(section.cut), this.through() === null ? section.id : null);
  }

  /** It is gone from this window too, where another window keeps it as a loose cut. */
  protected removeSection(section: SceneSection): void {
    this.cuts.leave(section.id);
    this.cameras()?.sections.remove(section.id);
  }

  private readonly followCuts = effect(() => {
    this.cuts.active();
    this.cuts.cut();
    this.stretch();
    if (!this.drawing()) return;
    untracked(() => {
      if (!this.dragging) this.settleCuts();
    });
  });

  private readonly followWaiting = effect(() => {
    const waiting = this.cuts.waiting();
    const strip = this.cuts.strip();
    if (!this.drawing() || this.viewer === null) return;
    this.viewer.tapped = waiting ? (on) => this.cutAt(on) : strip !== null ? (on, ray) => this.stripAt(this.lineEnd(on, ray)) : null;
    if (strip === null) untracked(() => this.showLine(null, null));
  });

  // ---- a strip of a cloud (D43) ----

  /** From above and without perspective, where a wall is a line and a press says where, however high what it hits is. */
  protected drawStrip(): void {
    this.setOrthographic(true);
    this.setView('top');
    this.cuts.strip.set({ from: null });
  }

  /** From above, both ends are taken at one height: straight down is not quite straight, so a roof and a floor under one pixel lie some millimetres apart. */
  private lineEnd(on: SurfacePoint | null, ray: ViewRay): Vec3 | null {
    return Math.abs(ray.direction[2]) > 0.99 ? this.onLevel(ray) : (on?.point ?? this.onLevel(ray));
  }

  private stripAt(point: Vec3 | null): void {
    const [strip, bounds] = [this.cuts.strip(), this.bounds()];
    if (strip === null || bounds === null || point === null) return;
    const { from } = strip;
    if (from === null) {
      this.cuts.strip.set({ from: point });
      return this.showLine(point, point);
    }
    // A double press is no line.
    if (Math.hypot(point[0] - from[0], point[1] - from[1]) < STRIP) return;
    const [low, high] = [bounds.min[2], bounds.max[2]];
    const room = 0.02 * (high - low) + 1;
    this.cuts.add(this.inScene(stripBox({ from: [from[0], from[1]], to: [point[0], point[1]], front: STRIP / 2, back: STRIP / 2, low: low - room, high: high + room })));
  }

  /** The line follows the mouse to where it would end. */
  protected drawTo({ offsetX, offsetY }: PointerEvent): void {
    const from = this.cuts.strip()?.from ?? null;
    if (from === null || this.viewer === null) return;
    const to = this.onLevel(this.viewer.rayAt(offsetX, offsetY));
    if (to !== null) this.showLine(from, to);
  }

  /** The line, with a cross at its beginning: a finger doesn't show where it is before it presses. */
  private showLine(from: Vec3 | null, to: Vec3 | null): void {
    const viewer = this.viewer;
    if (viewer === null || (from === null && this.line.lines === null)) return;
    viewer.changed(this.line);
    if (from === null || to === null) this.line.lines = null;
    else {
      const bounds = this.bounds();
      const cross = bounds === null ? STRIP : 0.01 * Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1]);
      this.line.matrix = mat4Translate(...from);
      this.line.lines = Float32Array.from([-cross, 0, 0, cross, 0, 0, 0, -cross, 0, 0, cross, 0, 0, 0, 0, to[0] - from[0], to[1] - from[1], 0]);
    }
    viewer.render();
  }

  /** Where a look goes through the level in the middle of everything. */
  private onLevel({ origin, direction }: ViewRay): Vec3 | null {
    const bounds = this.bounds();
    if (bounds === null || Math.abs(direction[2]) < 1e-3) return null;
    const z = boundsCenter(bounds)[2];
    return vec3Add(origin, vec3Scale(direction, (z - origin[2]) / direction[2]));
  }

  /** What a floor plan is of: everything, at the height of doors and windows. */
  protected cutLevelStrip(): void {
    const bounds = this.bounds();
    if (bounds === null) return;
    const [x, y, z] = boundsCenter(bounds);
    const [low, high] = [bounds.min[2], bounds.max[2]];
    const at = high - low > 2 * PLAN_HEIGHT * this.stretch() ? low + PLAN_HEIGHT * this.stretch() : z;
    const room = 2 + 0.02 * Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1]);
    this.cuts.add(this.inScene({ kind: 'box', center: [x, y, at], size: [bounds.max[0] - bounds.min[0] + room, bounds.max[1] - bounds.min[1] + room, STRIP * this.stretch()], turn: 0, level: true }));
  }

  private readonly followSection = effect((onCleanup) => {
    const cameras = this.cameras();
    if (cameras === null || !this.ready() || !this.drawing()) return;
    onCleanup(untracked(() => cameras.section.ready(() => this.cuts.waiting.set(this.cuts.room('plane')))));
  });

  private planes(): CutPlane[] {
    return cutPlanes(this.cuts.active().map((cut) => stretchedCut(cut, this.stretch())));
  }

  /** The picture as it is cut, and the chosen cut in it. */
  private showCuts(bounds = this.bounds()): void {
    const viewer = this.viewer;
    if (viewer === null) return;
    viewer.cut = this.planes();
    this.placeCutMarks(bounds);
    viewer.render();
  }

  /** The chosen cut with its blocks, and the others with their names when sections are marked: also the kept ones that don't cut this window now. */
  private placeCutMarks(bounds: Bounds3 | null): void {
    // While its nodes are still there: what the graphics card has of them goes with them.
    this.viewer?.changed(this.cutMarks);
    for (const old of [...this.cutMarks.children]) this.cutMarks.remove(old);
    this.cutMark = null;
    this.markedCuts = [];
    if (bounds === null) return;
    const [off, chosen, cuts, ids, sections] = [this.cuts.off(), this.cuts.chosen(), this.cuts.all(), this.cuts.sections(), this.sections()];
    const all = this.marksShown.sections() && this.through() === null;
    cuts.forEach((cut, at) => {
      const inHand = at === chosen && !off;
      if (!inHand && !all) return;
      const section = sections.find(({ id }) => id === ids[at]) ?? null;
      const mark = cutMark(stretchedCut(cut, this.stretch()), bounds, { grips: inHand, dim: off, strip: this.strips() });
      if (inHand) this.cutMark = mark;
      const name = section?.name ?? `${this.language.t(`app.cutKind_${cut.kind}`)} ${at + 1}`;
      this.markedCuts.push({ id: `cut ${at}`, name, thing: { kind: 'cut', at, section }, bright: !off, kept: inHand, mark });
    });
    for (const section of all ? sections : []) {
      if (ids.includes(section.id)) continue;
      const mark = cutMark(stretchedCut(cutOf(section.cut), this.stretch()), bounds, { grips: false, dim: true });
      this.markedCuts.push({ id: `section ${section.id}`, name: section.name, thing: { kind: 'section', section }, bright: false, kept: false, mark });
    }
    for (const { mark } of this.markedCuts) this.cutMarks.add(mark.node);
  }

  private readonly followCutMarks = effect(() => {
    this.sections();
    this.marksShown.sections();
    this.through();
    this.cuts.off();
    this.cuts.chosen();
    this.language.language();
    if (!this.drawing()) return;
    untracked(() => {
      if (this.dragging) return;
      this.placeCutMarks(this.bounds());
      this.viewer?.render();
    });
  });

  private settleCuts(): void {
    this.showCuts();
    this.unfilled.set([this.scene(), ...this.framing()].flatMap((node) => openBodies(node, this.planes())));
    const name = this.remembers();
    if (this.through() === null && name !== null && !this.over) rememberCuts(name, this.ownCuts());
  }

  private ownCuts(): WindowCuts {
    return { cuts: this.cuts.all(), off: this.cuts.off(), sections: this.cuts.sections() };
  }

  /** A cut that was made in the picture, where heights can be larger than they are. */
  private inScene(cut: Cut): Cut {
    return stretchedCut(cut, 1 / this.stretch());
  }

  /** A plane on the face, or the points, that was clicked: what is before it goes. A click beside everything leaves the user another try. */
  private cutAt(on: SurfacePoint | null): void {
    if (on !== null) this.cuts.add(cutOnSurface(on, this.stretch()));
  }

  protected cutMiddle(which: MiddlePlane): void {
    const bounds = this.bounds();
    if (bounds !== null) this.cuts.add(this.inScene({ kind: 'plane', at: boundsCenter(bounds), normal: MIDDLE_NORMALS[which] }));
  }

  /** It takes nothing away yet: its sides are pulled in. */
  protected cutAround(): void {
    const bounds = this.bounds();
    if (bounds === null) return;
    const room = 0.02 * Math.max(...bounds.max.map((most, axis) => most - bounds.min[axis]), 1e-3);
    const size = bounds.max.map((most, axis) => most - bounds.min[axis] + room) as [number, number, number];
    this.cuts.add(this.inScene({ kind: 'box', center: boundsCenter(bounds), size, turn: 0 }));
  }

  protected faceCut(): void {
    const cut = this.cuts.cut();
    if (cut === null) return;
    if (cut.kind === 'box') {
      const seen = stretchedCut(cut, this.stretch());
      if (seen.kind !== 'box' || !this.strips()) return;
      const { box, level } = stripOf(seen);
      const frame = stripFrame(box, level);
      this.setOrthographic(true);
      this.viewer?.face(vec3Scale(frame.forward, -1));
      this.viewer?.fit(stripBounds(frame));
      // A resize leaves it as it is.
      this.moved = true;
      return;
    }
    const seen = stretchedCut(cut, this.stretch());
    this.moved = false;
    if (seen.kind !== 'box') this.viewer?.face(seen.normal);
    this.frameAll();
  }

  /** A press on one of its blocks moves the chosen cut along its own direction. */
  private takeCut(hit: RayHit): Drag | null {
    const grip = this.cutMark?.grips.get(hit.node);
    if (grip === undefined) return null;
    const bounds = this.bounds();
    this.dragging = true;
    return {
      over: { along: grip.along },
      to: (point) => {
        this.cuts.change(this.inScene(grip.moved(vec3Dot(grip.along, vec3Sub(point, hit.point)))));
        this.showCuts(bounds);
      },
      end: () => {
        this.dragging = false;
        this.keepMoved();
        this.settleSections();
        this.settleCuts();
      },
    };
  }

  // ---- the cameras ----

  /** Whether that was the window's other picture: everything, where this is a board alone, or the other way round. */
  private isElsewhere({ scene }: WindowBefore): boolean {
    const view = this.view();
    return view !== null && (scene.board === null) !== (view.scene().board === null);
  }

  /** What the window shows now, as a camera keeps it: cuts too. */
  private sceneNow(view: SceneView): CameraScene {
    return { ...view.scene(), cuts: this.cuts.all().map(keptCut) };
  }

  /** A camera chosen, changed or left: the window follows, unless the user changed it here. */
  private readonly followCamera = effect(() => {
    const [cameras, view, camera] = [this.cameras(), this.view(), this.through()];
    if (!this.drawing()) return;
    untracked(() => {
      if (camera !== null && view !== null) {
        // A window that wasn't looking through one shows it whoever changed it last: another window can have.
        if (this.before === null) this.before = { window: this.viewer!.camera, moved: this.moved, scene: view.scene(), cuts: this.ownCuts() };
        else if (this.seen !== null && cameras?.isOwn(camera)) return;
        view.show(camera.scene);
        const cuts = (camera.scene.cuts ?? []).map(cutOf);
        if (this.seen === camera.id) this.cuts.follow(cuts);
        else this.cuts.show(cuts);
        this.seen = camera.id;
        this.shown = JSON.stringify(this.sceneNow(view));
        this.lookThrough();
      } else if (this.before !== null) {
        const { window, moved, scene, cuts } = this.before;
        // The camera was chosen in the other picture of this window, which puts the rest back when it is there.
        if (view !== null && this.isElsewhere(this.before) && view.sees(scene)) {
          this.over = true;
          view.show(scene);
          return;
        }
        this.restored = true;
        this.before = null;
        this.seen = null;
        this.frame.set(null);
        view?.show(scene);
        this.cuts.show(cuts.cuts, cuts.off, cuts.sections);
        this.settleSections();
        this.viewer!.camera = window;
        this.orthographic.set(window.orthographic);
        this.moved = moved;
        this.viewer!.render();
        this.reframe();
      }
    });
  });

  /** Something switched on or off while a camera is looked through is a change of the camera. */
  private readonly followScene = effect(() => {
    const [camera, view] = [this.through(), this.view()];
    if (camera === null || view === null || !this.drawing()) return;
    const now = JSON.stringify(this.sceneNow(view));
    untracked(() => {
      if (now === this.shown) return;
      this.shown = now;
      this.cameras()?.later('scene', () => ({ scene: this.sceneNow(view) }));
    });
  });

  private readonly followMarks = effect(() => {
    const open = this.camerasOpen();
    const shown = (open || this.marksShown.cameras()) && this.through() === null ? this.listed() : [];
    const movable = open && this.cameras()?.editable() === true;
    if (!this.drawing()) return;
    untracked(() => {
      const reach = shown.length > MOST_NAMES && !movable ? SHORT : 1;
      this.marked = shown.map((camera) => ({ camera, mark: cameraMark(placedOf(camera), movable, reach) }));
      this.placeMarks();
    });
  });

  private readonly followWindow = effect((onCleanup) => {
    const cameras = this.cameras();
    if (cameras === null || this.view() === null || !cameras.editable() || !this.ready() || !this.drawing()) return;
    onCleanup(untracked(() => cameras.here.ready(() => this.placeHere())));
    onCleanup(untracked(() => cameras.view.ready(() => this.keepView())));
  });

  private windowSize(): { readonly width: number; readonly height: number } {
    const { clientWidth, clientHeight } = this.canvas().nativeElement;
    return { width: Math.max(1, clientWidth), height: Math.max(1, clientHeight) };
  }

  /** The window through the camera as it is kept. */
  private lookThrough(): void {
    const camera = this.through();
    if (camera !== null) this.showThrough(placedOf(camera));
  }

  private showThrough(camera: PlacedCamera): void {
    if (this.viewer === null) return;
    const { width, height } = this.windowSize();
    this.frame.set(frameInWindow(camera, width, height));
    this.orthographic.set(false);
    this.viewer.camera = windowThrough(camera, width, height);
    this.viewer.render();
  }

  /** The window was turned, panned or zoomed: the camera that is looked through goes along. */
  private placeThrough(): void {
    const camera = this.through();
    if (camera === null) return;
    this.cameras()?.later('place', () => keptOf(cameraAfterWindow(placedOf(this.through() ?? camera), this.viewer!.camera)));
  }

  /** A new camera where the window looks from, and through it at once. */
  protected placeHere(): void {
    const [cameras, view, viewer] = [this.cameras(), this.view(), this.viewer];
    if (cameras === null || view === null || viewer === null) return;
    cameras.commit();
    const names = new Set(cameras.all().map(({ name }) => name));
    let at = 1;
    const nameOf = (): string => `${this.language.t('app.camName')} ${at}`;
    while (names.has(nameOf())) at++;
    const from = this.through();
    if (from !== null) {
      const { id: _, ...rest } = from;
      // Cuts that are off for a moment are none, as below.
      cameras.add({ ...rest, name: nameOf(), scene: { ...rest.scene, cuts: this.cuts.active().map(keptCut) } });
      return;
    }
    const [{ width, height }] = CAMERA_FRAMES;
    const size = this.windowSize();
    const placed = cameraFromWindow(viewer.camera, size.width / size.height, width, height, this.bounds() ?? undefined);
    // It sees what is seen here: cuts that are off for a moment are none.
    cameras.add({ name: nameOf(), ...keptOf(placed), background: null, scene: { ...view.scene(), cuts: this.cuts.active().map(keptCut) } });
  }

  /** The views that this window can show: they see what cameras do. */
  protected readonly keptViews = computed<readonly ImageView[]>(() => (this.cameras()?.views() ?? []).filter(({ scene }) => this.view()?.sees(scene) === true));

  /** The direction that the window looks in, with what it shows and how it is cut (D38). */
  protected keepView(): void {
    const [cameras, view, viewer] = [this.cameras(), this.view(), this.viewer];
    if (cameras === null || view === null || viewer === null) return;
    const names = new Set(cameras.views().map(({ name }) => name));
    let at = 1;
    const nameOf = (): string => `${this.language.t('app.viewName')} ${at}`;
    while (names.has(nameOf())) at++;
    const { forward, up } = cameraAxes(viewer.camera);
    const pointOf = ([x, y, z]: Vec3) => ({ x, y, z });
    cameras.addView({ name: nameOf(), direction: pointOf(forward), up: pointOf(up), scale: null, background: null, scene: { ...view.scene(), cuts: this.cuts.active().map(keptCut) } });
  }

  /** The window turns as the view looks. What it shows and cuts stays its own. */
  protected lookAsView({ direction: { x, y, z } }: ImageView): void {
    this.moved = false;
    this.withMarks = false;
    this.orthographic.set(true);
    if (this.viewer !== null) this.viewer.projection = 'orthographic';
    this.viewer?.face([-x, -y, -z]);
    this.frameAll();
  }

  /** The dialog is not in what is full screen, so that ends first. */
  protected async openExports(): Promise<void> {
    if (this.document.fullscreenElement != null) await this.document.exitFullscreen().catch(() => undefined);
    this.cameras()?.openExports();
  }

  /** The view stays where it is: *Fit* takes the marks in. */
  protected showMarks(part: MarksPart, on: boolean): void {
    this.marksShown.set(part, on);
  }

  private nameMarks(look: Look, height: number): void {
    // The chosen cut has its blocks: without the layer it needs no name.
    const cuts = this.marksShown.sections() && this.through() === null ? this.markedCuts : [];
    const all = [
      ...this.marked.map(({ camera: { id, name }, mark: { points } }) => ({ id: `camera ${id}`, name, points, kind: 'camera' as const, bright: true })),
      ...cuts.map(({ id, name, thing: { kind }, bright, kept, mark: { points } }) => ({ id, name, points, kind, bright, kept })),
    ];
    const named = nearestNamed(all, look);
    const marks = new Map(named.map((one) => [one.id, one]));
    for (const { camera, mark } of this.marked) mark.body(marks.has(`camera ${camera.id}`));
    this.names.set(cameraNames(named, look, this.windowSize().width, height).map((one) => ({ ...one, kind: marks.get(one.id)!.kind, bright: marks.get(one.id)!.bright })));
  }

  /** A camera is looked through. A cut is chosen, and a second press puts it down again; a section is switched on and off by it. */
  protected pressName({ id }: MarkName): void {
    const camera = this.marked.find((one) => `camera ${one.camera.id}` === id)?.camera;
    if (camera !== undefined) return this.cameras()?.look(camera.id);
    const thing = this.markedCuts.find((one) => one.id === id)?.thing;
    if (thing === undefined || thing.kind === 'camera') return;
    if (thing.kind === 'section') return this.useSection(thing.section);
    const inHand = this.cuts.chosen() === thing.at;
    if (this.cuts.off()) this.cuts.off.set(false);
    else if (inHand && thing.section !== null) return this.cuts.leave(thing.section.id);
    else if (inHand) return this.cuts.choose(thing.at);
    if (!inHand) this.cuts.choose(thing.at);
  }

  private placeMarks(): void {
    // While they are still there: what the graphics card has of them goes with them.
    this.viewer?.changed(this.marks);
    for (const old of [...this.marks.children]) this.marks.remove(old);
    for (const { mark } of this.marked) this.marks.add(mark.node);
  }

  /** A press on the body of a camera moves it, one on its aim turns it. */
  private takeCamera(hit: RayHit): Drag | null {
    const cameras = this.cameras();
    const taken = this.marked.flatMap(({ camera, mark }) => {
      const what = mark.handles.get(hit.node);
      return what === undefined ? [] : [{ camera, what }];
    })[0];
    if (taken === undefined || cameras === null || !cameras.editable()) return null;
    const from = placedOf(taken.camera);
    const start = from[taken.what];
    let now = from;
    return {
      over: 'facing',
      to: (point) => {
        const by = vec3Sub(point, hit.point);
        now = movedCamera(from, { [taken.what]: [start[0] + by[0], start[1] + by[1], start[2] + by[2]] as Vec3 });
        this.marked = this.marked.map((one) => (one.camera === taken.camera ? { ...one, mark: cameraMark(now, true) } : one));
        this.placeMarks();
      },
      end: () => {
        if (now !== from) cameras.change(taken.camera.id, keptOf(now));
      },
    };
  }

  /** In or out of full screen. A refusal (no user gesture, a policy) leaves it as it is; the button stays. */
  protected toggleFullScreen(): void {
    const whole = this.whole().nativeElement;
    if (this.document.fullscreenElement === whole) void this.document.exitFullscreen().catch(() => undefined);
    else void whole.requestFullscreen().catch(() => undefined);
  }

  /** A press or a wheel on the picture: the user takes the view over (the viewer's own controls turn, pan and zoom it). */
  protected userMoved(): void {
    this.moved = true;
  }

  /** While a finger or a button is down, the hand isn't still: the camera is kept once it is. */
  protected press(down: boolean): void {
    const cameras = this.cameras();
    if (cameras !== null) cameras.pressed = down;
    if (down) this.userMoved();
  }

  protected setOrthographic(on: boolean): void {
    this.orthographic.set(on);
    if (this.viewer !== null) this.viewer.projection = on ? 'orthographic' : 'perspective';
    // The two are fitted from different distances: without this, a fitted view stood too near once perspective came back.
    this.reframe();
  }

  protected async exportPng(): Promise<void> {
    if (this.viewer === null) return;
    this.cameras()?.commit();
    const camera = this.through();
    if (camera !== null) {
      // As an export of it has it: with its cuts, also while they are off here.
      const cut = cutPlanes((camera.scene.cuts ?? []).map((one) => stretchedCut(cutOf(one), this.stretch())));
      const picture = await pictureOf(placedOf(camera), camera.background, { nodes: [this.scene(), ...this.framing()], sources: this.sources(), heights: this.heights(), cut }, camera);
      return downloadFile(await pngOf(picture), `${this.fileName()} - ${camera.name}.png`);
    }
    this.handles.visible = false;
    const picture = this.viewer.toBlob('image/png');
    this.handles.visible = true;
    this.viewer.render();
    downloadFile(await picture, `${this.fileName()}.png`);
  }

  /** The scene is a node of its own, so this needs no WebGL. */
  protected exportGlb(): void {
    downloadFile(new Blob([writeGlb(this.scene()) as BlobPart], { type: 'model/gltf-binary' }), `${this.fileName()}.glb`);
  }
}
