import { DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import {
  cameraAfterWindow,
  cameraFromWindow,
  fitCamera,
  frameInWindow,
  lookOfCamera,
  movedCamera,
  SceneNode,
  unionBounds,
  vec3Sub,
  Viewer3D,
  windowThrough,
  writeGlb,
  type Bounds3,
  type Drag,
  type HeightRange,
  type OrbitCamera,
  type PlacedCamera,
  type RayHit,
  type SceneSource,
  type Vec3,
  type ViewName,
  type WindowFrame,
} from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { cameraMark, type CameraMark } from '../cameras/camera-marks';
import { pictureOf, pngOf } from '../cameras/camera-pictures';
import { CameraToolsComponent } from '../cameras/camera-tools.component';
import { keptOf, placedOf, type SceneCameras, type SceneView } from '../cameras/scene-cameras';
import { downloadFile } from '../images/image-export-delivery';
import { CAMERA_FRAMES, type CameraScene, type ImageCamera } from '../images/image-setup';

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

/**
 * Something in 3D (docs/mercator_pcb_PRD.md §5.10 T7, docs/mercator_multi_board_PRD.md §8.4): turned with the mouse or a finger (orbit, pan, zoom), seen from the
 * named views, over the whole screen, and kept as a PNG or a `.glb`. A board's window, an enclosure's and a project's page show themselves on it,
 * with their own notes over the picture and their own switches under it.
 *
 * With `cameras`, a camera can be placed where the window looks from (docs/mercator_3d_views_PRD.md D7). While one is looked through, everything
 * outside its frame is darkened, and turning, zooming and switching things off change the camera.
 */
@Component({
  selector: 'app-stage3d',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, CameraToolsComponent, SparkIconComponent, TranslateKeyPipe],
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
  /** The cameras are seen in the picture. */
  protected readonly camerasOpen = signal(false);
  /** Where the picture of the camera that is looked through lies in the window. */
  protected readonly frame = signal<WindowFrame | null>(null);
  private readonly marks = new SceneNode();
  private marked: { readonly camera: ImageCamera; readonly mark: CameraMark }[] = [];
  /** Half a side of the blocks that a camera is moved by, in pixels: more for a finger. */
  private readonly handleSize = this.document.defaultView?.matchMedia?.('(pointer: coarse)').matches === true ? 14 : 7;
  /** How the window was before a camera was looked through. */
  private before: { readonly window: OrbitCamera; readonly moved: boolean; readonly scene: CameraScene } | null = null;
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
          grab: (hit) => this.takeCamera(hit) ?? this.grab()?.(hit) ?? null,
          handles: this.marks,
          moved: () => this.placeThrough(),
          beforeDraw: (look, height) => this.marked.forEach(({ mark }) => mark.sized(look, height, this.handleSize)),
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
    const nodes = [this.scene(), this.beside(), this.marks];
    for (const shown of [...viewer.root.children]) if (!nodes.includes(shown)) viewer.root.remove(shown);
    // A stage that was here before this one can still hold them.
    for (const node of nodes) if (node !== null && node.parent !== viewer.root) viewer.root.add(node);
    const sources = this.sources();
    for (const source of this.sourced) if (!sources.includes(source)) viewer.removeSource(source);
    for (const source of sources) viewer.addSource(source);
    this.sourced = sources;
    viewer.changed(node);
    if (this.framed || !this.ready()) return;
    this.framed = true;
    if (this.through() !== null) return;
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

  private bounds(): Bounds3 | null {
    const boxes = [...[this.scene(), ...this.framing()].map((node) => node.worldBounds()), ...this.sources().map((source) => source.bounds())];
    return boxes.reduce<Bounds3 | null>((all, box) => unionBounds(all, box), null);
  }

  /** Everything in the window, or in the frame of the camera that is looked through: it steps back or comes nearer for that. */
  private frameAll(): void {
    const viewer = this.viewer;
    const [bounds, camera] = [this.bounds(), this.through()];
    if (viewer === null) return;
    if (camera === null) return viewer.fit(bounds ?? undefined);
    const placed = placedOf(camera);
    const { lens } = lookOfCamera(placed);
    if (bounds === null || lens.kind !== 'perspective') return;
    const fitted = fitCamera({ ...viewer.camera, fov: 2 * Math.atan(lens.tanHalf) }, bounds, camera.width / camera.height);
    this.showThrough(cameraAfterWindow(placed, fitted));
    this.placeThrough();
  }

  protected setView(name: ViewName): void {
    this.moved = false;
    this.viewer?.setView(name);
    this.frameAll();
  }

  protected fit(): void {
    this.moved = false;
    this.frameAll();
  }

  // ---- the cameras ----

  /** A camera chosen, changed or left: the window follows, unless the user changed it here. */
  private readonly followCamera = effect(() => {
    const [cameras, view, camera] = [this.cameras(), this.view(), this.through()];
    if (!this.drawing()) return;
    untracked(() => {
      if (camera !== null && view !== null) {
        // A window that wasn't looking through one shows it whoever changed it last: another window can have.
        if (this.before === null) this.before = { window: this.viewer!.camera, moved: this.moved, scene: view.scene() };
        else if (cameras?.isOwn(camera)) return;
        view.show(camera.scene);
        this.shown = JSON.stringify(view.scene());
        this.lookThrough();
      } else if (this.before !== null) {
        const { window, moved, scene } = this.before;
        this.before = null;
        this.frame.set(null);
        view?.show(scene);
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
    const now = JSON.stringify(view.scene());
    untracked(() => {
      if (now === this.shown) return;
      this.shown = now;
      this.cameras()?.later('scene', () => ({ scene: view.scene() }));
    });
  });

  private readonly followMarks = effect(() => {
    const shown = this.camerasOpen() && this.through() === null ? this.listed() : [];
    if (!this.drawing()) return;
    untracked(() => {
      this.marked = shown.map((camera) => ({ camera, mark: cameraMark(placedOf(camera)) }));
      this.placeMarks();
    });
  });

  private readonly followWindow = effect((onCleanup) => {
    const cameras = this.cameras();
    if (cameras === null || this.view() === null || !cameras.editable() || !this.ready() || !this.drawing()) return;
    onCleanup(untracked(() => cameras.windowReady(() => this.placeHere())));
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
      cameras.add({ ...rest, name: nameOf() });
      return;
    }
    const [{ width, height }] = CAMERA_FRAMES;
    const size = this.windowSize();
    const placed = cameraFromWindow(viewer.camera, size.width / size.height, width, height, this.bounds() ?? undefined);
    cameras.add({ name: nameOf(), ...keptOf(placed), background: null, scene: view.scene() });
  }

  /** The dialog is not in what is full screen, so that ends first. */
  protected async openExports(): Promise<void> {
    if (this.document.fullscreenElement != null) await this.document.exitFullscreen().catch(() => undefined);
    this.cameras()?.openExports();
  }

  private placeMarks(): void {
    for (const old of [...this.marks.children]) this.marks.remove(old);
    for (const { mark } of this.marked) this.marks.add(mark.node);
    this.viewer?.changed(this.marks);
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
        this.marked = this.marked.map((one) => (one.camera === taken.camera ? { ...one, mark: cameraMark(now) } : one));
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
      const picture = await pictureOf(placedOf(camera), camera.background, { nodes: [this.scene(), ...this.framing()], sources: this.sources(), heights: this.heights() }, camera);
      return downloadFile(await pngOf(picture), `${this.fileName()} - ${camera.name}.png`);
    }
    this.marks.visible = false;
    const picture = this.viewer.toBlob('image/png');
    this.marks.visible = true;
    this.viewer.render();
    downloadFile(await picture, `${this.fileName()}.png`);
  }

  /** The scene is a node of its own, so this needs no WebGL. */
  protected exportGlb(): void {
    downloadFile(new Blob([writeGlb(this.scene()) as BlobPart], { type: 'model/gltf-binary' }), `${this.fileName()}.glb`);
  }
}
