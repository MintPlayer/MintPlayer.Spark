import type { LayerState } from '@mintplayer/mercator-render';
import type { SceneNode } from '@mintplayer/mercator-view3d';
import { AssemblyModel, type AssemblyReader, type AssemblyWish } from '../assembly/assembly-model';
import { AssemblyScene, caseRound } from '../assembly/assembly-scene';
import type { Assembly } from '../assembly/assembly.protocol';
import type { CameraPicture, CameraPictureAsk } from '../images/image-export-types';
import type { CameraScene, ImageCamera } from '../images/image-setup';
import { boardScene } from '../pcb/board3d-scene';
import { DrawingInSpace } from '../space/drawing-in-space';
import type { WorkerSpace } from '../space/worker-space';
import { pictureOf, type PictureContent } from './camera-pictures';
import { placedOf } from './scene-cameras';

/** Whose cameras these are. */
export interface StudioSource {
  /** What belongs together, as the 3D windows show it. */
  wish(): AssemblyWish;
  /** The drawing whose boards a camera shows alone; null in a project. */
  drawingKey(): string | null;
  /** Where the units stand, in a project. */
  places?(assembly: Assembly): ReadonlyMap<string, readonly [number, number]>;
  /** The drawing itself, for the cameras of its own 3D window; none in a project. */
  drawing?(): { readonly space: WorkerSpace; readonly unit: number; readonly layers: readonly LayerState[] } | null;
}

/**
 * Makes the pictures of cameras for the exports (docs/mercator_3d_views_PRD.md D8), from the model itself and not from a window: no 3D window has to
 * be open, and what changed since is in them (D31). What was read stays until `close`, for the next preview.
 */
export class CameraStudio {
  private model: AssemblyModel | null = null;
  private drawing: { readonly space: WorkerSpace; readonly shown: DrawingInSpace } | null = null;

  constructor(
    private readonly reader: AssemblyReader,
    private readonly source: StudioSource,
    private readonly makeModel = (from: AssemblyReader): AssemblyModel => new AssemblyModel(from),
    private readonly draw = pictureOf,
  ) {}

  async pictures(asks: readonly CameraPictureAsk[], cameras: readonly ImageCamera[], signal: AbortSignal): Promise<CameraPicture[]> {
    const made: CameraPicture[] = [];
    // The cameras of the same implementations follow each other, so that the model is put together once for them.
    const wanted = cameras.filter(({ id }) => asks.some(({ camera }) => camera === id));
    wanted.sort((a, b) => JSON.stringify(a.scene.implementations).localeCompare(JSON.stringify(b.scene.implementations)));
    for (const camera of wanted) {
      const content = await this.contentFor(camera.scene, signal);
      for (const ask of asks.filter((one) => one.camera === camera.id)) {
        const { data } = await this.draw(placedOf(camera), camera.background, content, ask, signal);
        made.push({ ...ask, data });
      }
    }
    return made;
  }

  close(): void {
    this.model?.stop();
    this.model = null;
    this.drawing?.shown.stop();
    this.drawing = null;
  }

  private async contentFor(scene: CameraScene, signal: AbortSignal): Promise<PictureContent> {
    if (scene.drawing == null) return { nodes: await this.nodesFor(scene, signal) };
    const now = this.source.drawing?.() ?? null;
    if (now === null) throw new Error('The drawing that this camera shows is not open.');
    if (this.drawing?.space !== now.space) {
      this.drawing?.shown.stop();
      this.drawing = { space: now.space, shown: new DrawingInSpace(now.space) };
    }
    const { shown } = this.drawing;
    const { stretch, byHeight } = scene.drawing;
    shown.look({ unit: now.unit, layers: now.layers, stretch, hidden: new Set(scene.hidden.flatMap(({ layers = [] }) => layers)) });
    await shown.whole(signal);
    return { nodes: [], sources: [shown.source], heights: byHeight ? shown.source.heights3d() : null };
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

  private together({ cases, lids, hidden, apart }: CameraScene, model: AssemblyModel, assembly: Assembly): SceneNode {
    const scene = new AssemblyScene();
    scene.build(
      assembly,
      (look) => model.lookOf(look),
      (facts) => model.modelsOf(facts),
    );
    scene.place(this.source.places?.(assembly) ?? new Map());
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
