import { cutPlanes, stretchedCut, type CutPlane, type HeightRange, type Mat4, type SceneNode, type SceneSource } from '@mintplayer/mercator-view3d';
import { AssemblyModel, type AssemblyReader, type AssemblyWish } from '../assembly/assembly-model';
import { AssemblyScene, caseRound } from '../assembly/assembly-scene';
import type { Assembly } from '../assembly/assembly.protocol';
import { cutOf } from '../cuts/scene-cuts';
import type { CameraPicture, CameraPictureAsk } from '../images/image-export-types';
import type { CameraScene, ImageCamera, ImageView } from '../images/image-setup';
import { boardScene } from '../pcb/board3d-scene';
import { DrawingInSpace, heightsOf, together, type DrawingLook } from '../space/drawing-in-space';
import type { WorkerSpace } from '../space/worker-space';
import { pictureOf, viewPictureOf, type PictureContent } from './camera-pictures';
import { placedOf } from './scene-cameras';

/** A drawing in a camera's picture, and how the camera sees it. */
export interface StudioDrawing {
  readonly space: WorkerSpace;
  readonly look: DrawingLook;
}

/** A point cloud in a camera's picture, as the camera sees it. */
export interface StudioCloud {
  readonly source: SceneSource;
  /** The heights in the scene that most of its points are at. */
  readonly heights: HeightRange;
}

const isCloud = (one: StudioDrawing | StudioCloud): one is StudioCloud => 'source' in one;

/** The planes that a camera's picture is cut by: with heights as large as it shows them. */
const planesOf = ({ cuts = [], drawing }: CameraScene): CutPlane[] => cutPlanes(cuts.map((cut) => stretchedCut(cutOf(cut), drawing?.stretch ?? 1)));

/** Whose cameras these are. */
export interface StudioSource {
  /** What belongs together, as the 3D windows show it. */
  wish(): AssemblyWish;
  /** The drawing whose boards a camera shows alone; null in a project. */
  drawingKey(): string | null;
  /** Where the units stand, in a project. */
  places?(assembly: Assembly, scene: CameraScene): ReadonlyMap<string, Mat4>;
  /** The drawings that a camera sees: in a drawing's own 3D window the drawing alone, and in a project those that stand among the boards, with its point clouds. */
  drawings?(scene: CameraScene): Promise<readonly (StudioDrawing | StudioCloud)[]>;
  /** What `drawings` gave isn't needed any more. */
  closed?(): void;
}

/**
 * Makes the pictures of cameras for the exports (docs/mercator_3d_views_PRD.md D8), from the model itself and not from a window: no 3D window has to
 * be open, and what changed since is in them (D31). What was read stays until `close`, for the next preview.
 */
export class CameraStudio {
  private model: AssemblyModel | null = null;
  private readonly shown = new Map<WorkerSpace, DrawingInSpace>();

  constructor(
    private readonly reader: AssemblyReader,
    private readonly source: StudioSource,
    private readonly makeModel = (from: AssemblyReader): AssemblyModel => new AssemblyModel(from),
    private readonly draw = pictureOf,
    private readonly drawView = viewPictureOf,
  ) {}

  async pictures(asks: readonly CameraPictureAsk[], cameras: readonly ImageCamera[], signal: AbortSignal, views: readonly ImageView[] = []): Promise<CameraPicture[]> {
    const made: CameraPicture[] = [];
    // The cameras of the same implementations follow each other, so that the model is put together once for them.
    const wanted = [
      ...cameras.map((camera) => ({ id: camera.id, view: false, scene: camera.scene, picture: (content: PictureContent, ask: CameraPictureAsk) => this.draw(placedOf(camera), camera.background, content, ask, signal) })),
      ...views.map((view) => ({ id: view.id, view: true, scene: view.scene, picture: (content: PictureContent, ask: CameraPictureAsk) => this.drawView(view, content, ask, signal) })),
    ].flatMap((one) => {
      const own = asks.filter((ask) => ask.camera === one.id && (ask.view === true) === one.view);
      return own.length === 0 ? [] : [{ ...one, own }];
    });
    wanted.sort((a, b) => JSON.stringify(a.scene.implementations).localeCompare(JSON.stringify(b.scene.implementations)));
    for (const { scene, own, picture } of wanted) {
      const content = await this.contentFor(scene, signal);
      for (const ask of own) made.push({ ...ask, data: (await picture(content, ask)).data });
    }
    return made;
  }

  close(): void {
    this.model?.stop();
    this.model = null;
    this.keep([]);
    this.source.closed?.();
  }

  private async contentFor(scene: CameraScene, signal: AbortSignal): Promise<PictureContent> {
    const { drawing = null } = scene;
    const cut = planesOf(scene);
    // A drawing's own 3D window shows the drawing and nothing else.
    const nodes = drawing !== null && this.source.drawingKey() !== null ? [] : await this.nodesFor(scene, signal);
    if (drawing === null) return { nodes, cut };
    const things = (await this.source.drawings?.(scene)) ?? [];
    const clouds = things.filter(isCloud);
    const drawings = things.filter((one): one is StudioDrawing => !isCloud(one));
    signal.throwIfAborted();
    this.keep(drawings.map(({ space }) => space));
    const seen = drawings.map(({ space, look }) => {
      const one = this.shown.get(space) ?? new DrawingInSpace(space);
      this.shown.set(space, one);
      one.look(look);
      return one;
    });
    await Promise.all(seen.map((one) => one.whole(signal)));
    const sources = seen.map(({ source }) => source);
    const heights = drawing.byHeight ? together([heightsOf(sources), ...clouds.map((cloud) => cloud.heights)]) : null;
    return { nodes, sources: [...sources, ...clouds.map((cloud) => cloud.source)], heights, cut };
  }

  /** What was read of any other drawing is let go. */
  private keep(spaces: readonly WorkerSpace[]): void {
    for (const [space, one] of [...this.shown]) {
      if (spaces.includes(space)) continue;
      one.stop();
      this.shown.delete(space);
    }
  }

  private async nodesFor(scene: CameraScene, signal: AbortSignal): Promise<SceneNode[]> {
    const wish = this.source.wish();
    const model = (this.model ??= this.makeModel(this.reader));
    await model.show({ ...wish, implementations: { ...wish.implementations, ...Object.fromEntries(scene.implementations.map(({ design, implementation }) => [design, implementation])) } });
    await model.whole();
    signal.throwIfAborted();
    const assembly = model.assembly();
    if (assembly === undefined) throw new Error('The boards could not be put together.');
    return scene.board === null ? [this.together(scene, model, assembly)] : this.alone(scene, scene.board, model, assembly);
  }

  private together(camera: CameraScene, model: AssemblyModel, assembly: Assembly): SceneNode {
    const { cases, lids, hidden, apart } = camera;
    const scene = new AssemblyScene();
    scene.build(
      assembly,
      (look) => model.lookOf(look),
      (facts) => model.modelsOf(facts),
    );
    scene.place(this.source.places?.(assembly, camera) ?? new Map());
    scene.show({ case: cases, lid: lids, hidden: new Set(hidden.map(({ id }) => id)), apart });
    return scene.root;
  }

  /** A board lying where its own drawing has it, and round it the case that it stands in. */
  private alone({ cases, hidden }: CameraScene, board: number, model: AssemblyModel, assembly: Assembly): SceneNode[] {
    const key = this.source.drawingKey();
    const own = assembly.units.flatMap(({ boards }) => boards).find((one) => one.designKey === key && one.board === board);
    const facts = own === undefined ? undefined : model.lookOf(own.look);
    if (key === null || facts?.board == null) throw new Error('The board that this camera shows is gone, or there is nothing on it.');
    const off = new Set(hidden.flatMap(({ layers = [] }) => layers));
    const nodes = [...boardScene(facts.board, model.modelsOf(facts))].filter(([layer]) => !off.has(layer)).map(([, node]) => node);
    const round = cases === 'off' ? null : caseRound(assembly, key, board).case;
    return round === null ? nodes : [...nodes, round];
  }
}
