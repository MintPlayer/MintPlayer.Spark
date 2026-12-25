import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import type { StripPlane } from '@mintplayer/mercator-cad';
import {
  cutPlanes, mat4Multiply, mat4Scale, stretchedCut, stripFrame, TiledCloud, turnedAlong,
  type BoxCut, type Mat4, type PointBlock, type SceneSource, type StripFrame,
} from '@mintplayer/mercator-view3d';
import { sparkProgressPercent, type SparkProgress } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { DrawingUploadService, type NewDrawing } from '../import/drawing-upload.service';
import { cutOf, keptCut } from '../viewer/cuts/scene-cuts';
import { linkIdOf } from '../viewer/links/document-links';
import type { StripDrawer } from '../viewer/cuts/strip-drawer';
import type { SceneSection } from '../viewer/images/image-setup';
import { ImageSetupStore } from '../viewer/images/image-setup.store';
import type { ProjectOrigin } from './project-coordinates';
import { addBody } from './project-page';

/** Millimetres: one point is kept for each cell, and one pixel is as large. */
const CELL = 5;
/** The collecting's part of the time; storing the drawing takes the rest. */
const COLLECTING = 0.2;
/** From this thickness on the strip is of a surface, and not of what it cuts: the points of a drawing are too few for that, so a picture lies under them (D45). */
const SURFACE = 150;
/** A wall is looked for this near to the middle of a strip, in places of this size. */
const BESIDE = 300;
const PLACE = 20;

interface StripHost {
  /** The project's key. */
  key(): string;
  /** The keys of its drawings. */
  drawings(): ReadonlySet<string>;
  /** What the window shows, and how many times larger than they are its heights are shown. */
  sources(): readonly SceneSource[];
  stretch(): number;
  origin(): ProjectOrigin | null;
}

/** The drawings of the strips of a project's point clouds (docs/mercator_3d_views_PRD.md D44, D45). */
@Injectable()
export class ProjectStrips implements StripDrawer {
  private readonly http = inject(HttpClient);
  private readonly uploads = inject(DrawingUploadService);
  private readonly setup = inject(ImageSetupStore);
  private readonly lang = inject(SparkLanguageService);

  private readonly collecting = signal<{ readonly section: string; readonly part: number } | null>(null);
  private readonly storing = signal<SparkProgress | null>(null);
  readonly busy = computed(() => {
    const [now, phases] = [this.collecting(), this.storing()?.phases() ?? []];
    if (now === null) return null;
    const stored = phases.reduce((sum, phase) => sum + sparkProgressPercent(phase), 0) / (100 * Math.max(1, phases.length));
    return { section: now.section, part: COLLECTING * now.part + (1 - COLLECTING) * stored };
  });
  readonly error = signal<string | null>(null);
  private host: StripHost | null = null;
  private stopping: AbortController | null = null;

  /** Whose strips they are. */
  of(host: StripHost): void {
    this.host = host;
  }

  drawingOf({ made, cut }: SceneSection): { readonly link: readonly unknown[]; readonly outdated: boolean } | null {
    // One that was deleted, or taken out of the project, is made anew.
    if (made == null || this.host?.drawings().has(made.drawing) !== true) return null;
    // The server answers with every field of a cut, so the two are compared as the window has them.
    return { link: ['/d', linkIdOf(made.drawing)], outdated: JSON.stringify(cutOf(made.cut)) !== JSON.stringify(cutOf(cut)) };
  }

  stop(): void {
    this.stopping?.abort();
  }

  async make(section: SceneSection, { box, level }: { readonly box: BoxCut; readonly level: boolean }): Promise<void> {
    const host = this.host;
    if (host === null || this.stopping !== null) return;
    const { signal: stopped } = (this.stopping = new AbortController());
    const told = (part: number): void => this.collecting.set({ section: section.id, part });
    told(0);
    this.error.set(null);
    try {
      const frame = stripFrame(box, level);
      const cut = keptCut(box);
      const strip = await this.collect(host, box, frame, stopped, told);
      const { fillStrip, MOST_STRIP_POINTS } = await import('@mintplayer/mercator-cad');
      const { x, y, depth } = strip.points(MOST_STRIP_POINTS);
      if (x.length === 0) throw new Error(this.lang.t('app.stripEmpty'));
      const metres = (all: ArrayLike<number>): Float64Array => Float64Array.from(all, (value) => value / 1000);
      const plane = planeOf(frame, level, host.origin());
      const picture = level || frame.depth < SURFACE ? null : strip.picture();
      const name = `${this.lang.t(level ? 'app.cutStripLevel' : 'app.cutSection')} ${section.name}`;
      const layers = { points: this.lang.t('app.stripLayerPoints'), picture: this.lang.t('app.stripLayerPicture') };
      const drawing: NewDrawing = {
        ...(level && plane.crs !== null ? { crs: plane.crs } : {}),
        fill: (document, place) => {
          const pixel = (picture?.pixel ?? 0) / 1000;
          fillStrip(document, plane, layers, { x: metres(x), y: metres(y), depth: metres(depth) }, place === null ? undefined : (layer) => place(layer, [pixel, 0, 0, pixel, 0, plane.origin[2]]));
        },
        ...(picture === null ? {} : { picture: { file: await pngOf(picture), name: `${name}.png` } }),
      };
      stopped.throwIfAborted();
      const options = { signal: stopped, progress: (progress: SparkProgress) => this.storing.set(progress) };
      const known = this.drawingOf(section) === null ? null : section.made!.drawing;
      if (known === null) {
        const { key } = await this.uploads.makeDrawing(name, drawing, options);
        try {
          await firstValueFrom(this.http.post(`/api/mercator/projects/${encodeURIComponent(host.key())}/members`, addBody([{ type: 'drawing', id: `drawings/${key}` }])));
        } catch (error) {
          await this.uploads.discard(key);
          throw error;
        }
        this.setup.changeSection(section.id, { made: { drawing: key, cut } });
      } else {
        await this.uploads.remakeDrawing({ key: known, name }, drawing, 'app.stripSnapshot', options);
        this.setup.changeSection(section.id, { made: { drawing: known, cut } });
      }
    } catch (error) {
      if (!stopped.aborted) this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.stopping = null;
      this.collecting.set(null);
      this.storing.set(null);
    }
  }

  async along(box: BoxCut): Promise<BoxCut | null> {
    const host = this.host;
    if (host === null || this.stopping !== null) return null;
    const { signal: stopped } = (this.stopping = new AbortController());
    this.collecting.set({ section: '', part: 0 });
    this.error.set(null);
    try {
      const [{ UprightPoints }, { wallAlong }] = await Promise.all([import('@mintplayer/mercator-cloud'), import('@mintplayer/mercator-fit')]);
      const [long, thick, high] = box.size;
      const wide: BoxCut = { ...box, size: [long, 2 * BESIDE, high] };
      const upright = new UprightPoints(stripFrame(wide, true), PLACE);
      await this.pointsIn(host, wide, stopped, () => undefined, (block, place) => upright.add(block, place));
      const { x, y } = upright.places();
      const wall = wallAlong({ x: x.map((value) => value / 1000), y: y.map((value) => (value - BESIDE) / 1000) }, long / 1000);
      if (wall === null) throw new Error(this.lang.t('app.stripNoWall'));
      // A thin strip is meant to be in the wall. A thick one stands so far before and behind it as the user wants.
      return turnedAlong(box, wall.turn, thick < SURFACE ? wall.beside * 1000 : 0);
    } catch (error) {
      if (!stopped.aborted) this.error.set(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      this.stopping = null;
      this.collecting.set(null);
    }
  }

  /** Every point of the clouds that are shown. */
  private async collect(host: StripHost, box: BoxCut, frame: StripFrame, stopped: AbortSignal, told: (part: number) => void) {
    const { StripPoints } = await import('@mintplayer/mercator-cloud');
    // Of a thin strip the middle counts, where its line was drawn; of a surface what is in front.
    const strip = new StripPoints(frame, CELL, frame.depth < SURFACE ? frame.depth / 2 : 0);
    await this.pointsIn(host, box, stopped, told, (block, place) => strip.add(block, place));
    return strip;
  }

  /** Between two tiles the page goes on (S22). */
  private async pointsIn(host: StripHost, box: BoxCut, stopped: AbortSignal, told: (part: number) => void, add: (block: PointBlock, place: Mat4) => void): Promise<void> {
    const stretch = host.stretch();
    const planes = cutPlanes([stretchedCut(box, stretch)]);
    const clouds = host.sources().filter((source): source is TiledCloud => source instanceof TiledCloud);
    for (const [i, cloud] of clouds.entries()) {
      const place = mat4Multiply(mat4Scale(1, 1, 1 / stretch), cloud.placed);
      for await (const block of cloud.pointsAfter(planes, stopped, (part) => told((i + part) / clouds.length))) add(block, place);
    }
  }
}

/** In metres and the project's coordinates, as its drawings are. */
function planeOf({ origin, right, up, width, height, depth }: StripFrame, level: boolean, project: ProjectOrigin | null): StripPlane {
  const { x, y, z } = project ?? { x: 0, y: 0, z: 0 };
  return {
    origin: [origin[0] / 1000 + x, origin[1] / 1000 + y, origin[2] / 1000 + z],
    right: [right[0], right[1], right[2]],
    up: [up[0], up[1], up[2]],
    width: width / 1000,
    height: height / 1000,
    depth: depth / 1000,
    level,
    crs: project?.crs ?? null,
  };
}

async function pngOf({ width, height, data }: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }): Promise<Blob> {
  // Not with a canvas: the browser encodes that when the page is idle, which took 7 seconds beside a 3D window.
  const { PngEncoder } = await import('@mintplayer/mercator-plot');
  const png = new PngEncoder(width, height, true);
  await png.addRows(data);
  return new Blob((await png.finish()) as BlobPart[], { type: 'image/png' });
}
