import { afterNextRender, ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChildren } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { syntheticSurvey } from '@mintplayer/mercator-cad';
import {
  BACKGROUND,
  GlyphAtlas,
  RASTER_SIZE,
  RasterDrawer,
  Renderer,
  buildScene,
  cellBounds,
  childNode,
  composeRaster,
  compositeRaster,
  withHatches,
  type CellNode,
} from '@mintplayer/mercator-render';

/** How far two opaque images are apart, over their RGB channels. */
interface Difference {
  maxDiff: number;
  meanDiff: number;
  /** The share of pixels with a channel more than 16 apart. */
  differing: number;
}

function difference(a: Uint8Array, b: Uint8Array): Difference {
  let max = 0;
  let sum = 0;
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    let pixel = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i + c] - b[i + c]);
      sum += d;
      pixel = Math.max(pixel, d);
    }
    max = Math.max(max, pixel);
    if (pixel > 16) differing++;
  }
  const pixels = a.length / 4;
  return { maxDiff: max, meanDiff: Math.round((sum / (pixels * 3)) * 100) / 100, differing: Math.round((differing / pixels) * 10_000) / 10_000 };
}

/**
 * S16's comparison (PRD §5.16): a synthetic survey filling one node's square (`?n=` entities, default 100,000, at
 * `?level=`, default 11), drawn three ways at the zoom where the view switches between a raster and what lies under
 * it: from the vectors directly, as its raster drawn from the vectors, and as its raster composed from its four
 * children. Each raster is laid over the background as the view would. The differences, and the layer image's
 * coverage, are on `window.__rasterResult`.
 */
@Component({
  selector: 'app-raster-bench',
  template: `
    <main class="raster-bench">
      <p data-raster-status>{{ status() }}</p>
      <div class="raster-bench-images">
        @for (label of labels; track label) {
          <figure>
            <canvas #image [width]="size" [height]="size"></canvas>
            <figcaption>{{ label }}</figcaption>
          </figure>
        }
      </div>
      @if (result(); as r) {
        <pre data-raster-result>{{ json(r) }}</pre>
      }
    </main>
  `,
  styleUrl: './raster-bench.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class RasterBenchComponent {
  protected readonly size = RASTER_SIZE;
  protected readonly labels = ['Vectors', 'Raster from the vectors', 'Raster composed from its children', 'Composed − vectors (×4)', 'Layer image'];
  protected readonly status = signal('');
  protected readonly result = signal<unknown>(undefined);
  private readonly images = viewChildren<ElementRef<HTMLCanvasElement>>('image');
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;

  constructor() {
    afterNextRender(() => void this.run());
  }

  private async run(): Promise<void> {
    try {
      const count = Number(this.params.get('n') ?? 100_000);
      const level = Number(this.params.get('level') ?? 11);
      const side = 2 ** level;
      // A node's square, near the synthetic survey's usual place: the index counts from -2^39.
      const node: CellNode = { level, ix: Math.floor((150_000 + 2 ** 39) / side), iy: Math.floor((170_000 + 2 ** 39) / side) };
      const [minX, minY, maxX, maxY] = cellBounds(node);
      this.status.set(`Generating ${count.toLocaleString()} entities`);
      await new Promise((resolve) => setTimeout(resolve));
      const document = withHatches(syntheticSurvey(count, { origin: [minX, minY], size: side }));
      const entities = document.modelSpace()!.entities;

      this.status.set('Drawing');
      const view = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, pixel: side / RASTER_SIZE };
      const atlas = new GlyphAtlas();
      const vectorRenderer = new Renderer(new OffscreenCanvas(RASTER_SIZE, RASTER_SIZE), atlas);
      vectorRenderer.impostorsEnabled = false;
      vectorRenderer.setScene(buildScene(document, { glyphs: atlas }, entities));
      vectorRenderer.setView(view);
      vectorRenderer.render();
      const vectors = vectorRenderer.readFrame();
      vectorRenderer.dispose();

      const drawer = new RasterDrawer();
      drawer.setEntities(document, entities);
      const fromVectors = drawer.draw(node);
      const children = [0, 1, 2, 3].map((child) => drawer.draw(childNode(node, child)));
      const composed = composeRaster(children);
      drawer.dispose();

      const background = BACKGROUND.dark;
      const shownFromVectors = compositeRaster(fromVectors.colour, background);
      const shownComposed = compositeRaster(composed.colour, background);
      const diffImage = new Uint8Array(vectors.length);
      for (let i = 0; i < vectors.length; i += 4) {
        const d = Math.max(...[0, 1, 2].map((c) => Math.abs(shownComposed[i + c] - vectors[i + c])));
        diffImage.fill(Math.min(255, d * 4), i, i + 3);
        diffImage[i + 3] = 255;
      }
      // The layer image in false colour: each layer index a hue, black where none.
      const layerImage = new Uint8Array(vectors.length);
      let covered = 0;
      let withLayer = 0;
      for (let i = 0; i < vectors.length; i += 4) {
        const has = fromVectors.layer[i + 2] !== 0;
        if (fromVectors.colour[i + 3] >= 128) {
          covered++;
          if (has) withLayer++;
        }
        const index = fromVectors.layer[i] + 256 * fromVectors.layer[i + 1];
        layerImage[i] = has ? (index * 97) % 256 : 0;
        layerImage[i + 1] = has ? (index * 53 + 80) % 256 : 0;
        layerImage[i + 2] = has ? (index * 29 + 160) % 256 : 0;
        layerImage[i + 3] = 255;
      }

      const shown = [vectors, shownFromVectors, shownComposed, diffImage, layerImage];
      this.images().forEach((canvas, i) => {
        canvas.nativeElement.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(shown[i]), RASTER_SIZE, RASTER_SIZE), 0, 0);
      });
      const result = {
        count,
        level,
        unitsPerPixel: side / RASTER_SIZE,
        primitives: fromVectors.primitives,
        fromVectorsVersusVectors: difference(shownFromVectors, vectors),
        composedVersusVectors: difference(shownComposed, vectors),
        // Of the pixels at least half covered in colour, the share the layer image names a layer for.
        layerCoverage: covered === 0 ? null : Math.round((withLayer / covered) * 10_000) / 10_000,
      };
      this.result.set(result);
      (window as unknown as { __rasterResult?: unknown }).__rasterResult = result;
      this.status.set('Done');
    } catch (error) {
      const result = { ok: false, error: error instanceof Error ? error.message : String(error) };
      this.result.set(result);
      (window as unknown as { __rasterResult?: unknown }).__rasterResult = result;
      this.status.set('Failed');
    }
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }
}
