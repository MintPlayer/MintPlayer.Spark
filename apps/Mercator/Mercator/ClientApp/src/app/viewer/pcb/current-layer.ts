import { computed, signal, type Signal } from '@angular/core';
import type { LayerState } from '@mintplayer/mercator-render';
import type { PropertyChange } from '@mintplayer/mercator-snap';
import { defaultLayer, type LayerSpace } from './pcb-layers';

/**
 * The layer new shapes go on (docs/mercator_command_ui_PRD.md D32): one, which every tool uses. A design's board and its sheets remember their own. It is
 * the user's for this visit, and the drawing's header is left as it is.
 */
export class CurrentLayer {
  private readonly chosen = signal<ReadonlyMap<LayerSpace, string>>(new Map());

  constructor(
    private readonly layers: Signal<readonly LayerState[]>,
    private readonly space: Signal<LayerSpace>,
  ) {}

  /** The layer, or null when the drawing has none yet. One that was chosen and is gone gives way to the space's own. */
  readonly state = computed<LayerState | null>(() => {
    const name = this.chosen().get(this.space());
    return this.layers().find((layer) => layer.name === name) ?? defaultLayer(this.layers(), this.space());
  });

  /** What new shapes take of it. Null in an ordinary drawing while nobody chose one: the worker then uses the drawing's own. */
  readonly change = computed<PropertyChange | null>(() => {
    const layer = this.state();
    if (layer === null || (this.space() === 'drawing' && !this.chosen().has('drawing'))) return null;
    return { key: 'layer', value: layer.name };
  });

  choose(name: string): void {
    this.chosen.update((chosen) => new Map(chosen).set(this.space(), name));
  }

  /** Another drawing is open. */
  reset(): void {
    this.chosen.set(new Map());
  }
}
