import { DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { unionBounds, Viewer3D, writeGlb, type Bounds3, type Drag, type RayHit, type SceneNode, type ViewName } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { downloadFile } from '../images/image-export-delivery';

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
 */
@Component({
  selector: 'app-stage3d',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, SparkIconComponent, TranslateKeyPipe],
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
  /** Whether there is something to see: it is framed the first time there is, and can be kept only then. */
  readonly ready = input(false);
  /** The name of the picture, for who can't see it. */
  readonly label = input.required<string>();
  /** The files' name, without an extension. */
  readonly fileName = input.required<string>();
  /** Asked what a press takes hold of, to move it instead of turning the view. */
  readonly grab = input<((hit: RayHit) => Drag | null) | null>(null);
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
  /** Null until the first frame, and when the browser has no WebGL2. */
  private view: Viewer3D | null = null;
  private framed = false;
  /** The user turned, panned or zoomed the view: a resize keeps their view rather than framing again. */
  private moved = false;

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      try {
        this.view = new Viewer3D(this.canvas().nativeElement, { background: [0.16, 0.17, 0.19, 1], grab: (hit) => this.grab()?.(hit) ?? null });
      } catch {
        this.blind.set(true);
        this.unsupported.emit();
        return;
      }
      // The dock resizes the window, and the notes under the picture take room from it: the drawing buffer follows the canvas's own box.
      // Until the user moves the view, it is framed again for the new size (the dock settles its panes after the first frame).
      const resize = new ResizeObserver(() => {
        this.view?.resize();
        if (this.framed && !this.moved) this.frame();
      });
      resize.observe(this.canvas().nativeElement);
      destroyed.onDestroy(() => resize.disconnect());
      const fullScreenChanged = () => this.fullScreen.set(this.document.fullscreenElement === this.whole().nativeElement);
      this.document.addEventListener('fullscreenchange', fullScreenChanged);
      destroyed.onDestroy(() => this.document.removeEventListener('fullscreenchange', fullScreenChanged));
      this.redraw();
    });
    destroyed.onDestroy(() => {
      this.view?.dispose();
      this.view = null;
    });
  }

  private readonly follow = effect(() => {
    this.scene();
    this.beside();
    this.ready();
    untracked(() => this.redraw());
  });

  /** The scene, or one node of it, was made again. */
  redraw(node?: SceneNode): void {
    const view = this.view;
    if (view === null) return;
    const beside = this.beside();
    for (const shown of [...view.root.children]) if (shown !== this.scene() && shown !== beside) view.root.remove(shown);
    // A stage that was here before this one can still hold them.
    for (const node of [this.scene(), beside]) if (node !== null && node.parent !== view.root) view.root.add(node);
    view.changed(node);
    if (this.framed || !this.ready()) return;
    this.framed = true;
    view.setView('iso');
    this.frame();
  }

  /** Something of the scene was shown, hidden or moved. */
  render(): void {
    this.view?.render();
  }

  /** The whole scene in view, unless the user has a view of their own. */
  reframe(): void {
    if (this.framed && !this.moved) this.frame();
  }

  private frame(): void {
    const bounds = [this.scene(), ...this.framing()].reduce<Bounds3 | null>((all, node) => unionBounds(all, node.worldBounds()), null);
    this.view?.fit(bounds ?? undefined);
  }

  protected setView(name: ViewName): void {
    this.moved = false;
    this.view?.setView(name);
    this.frame();
  }

  protected fit(): void {
    this.moved = false;
    this.frame();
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

  protected setOrthographic(on: boolean): void {
    this.orthographic.set(on);
    if (this.view !== null) this.view.projection = on ? 'orthographic' : 'perspective';
    // The two are fitted from different distances: without this, a fitted view stood too near once perspective came back.
    this.reframe();
  }

  protected async exportPng(): Promise<void> {
    if (this.view === null) return;
    downloadFile(await this.view.toBlob('image/png'), `${this.fileName()}.png`);
  }

  /** The scene is a node of its own, so this needs no WebGL. */
  protected exportGlb(): void {
    downloadFile(new Blob([writeGlb(this.scene()) as BlobPart], { type: 'model/gltf-binary' }), `${this.fileName()}.glb`);
  }
}
