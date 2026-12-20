import type { AutorouteSettings } from '@mintplayer/mercator-snap';

// AUTOROUTE's settings of last time (docs/mercator_pcb_quality_PRD.md Q-D31): what it goes for is the user's way of working and stays in the browser; the
// layers belong to the drawing, and stay as long as the page is open.

const STORAGE_KEY = 'mercator.autoroute.aim';
const AIMS: readonly AutorouteSettings['aim'][] = ['balanced', 'vias', 'length'];

export class AutorouteSettingsKept {
  private readonly layers = new Map<string, number>();

  of(drawing: string, copperCount: number): AutorouteSettings {
    const every = (1 << copperCount) - 1;
    const stored = localStorage.getItem(STORAGE_KEY);
    // Layers the board has no more are left out; without any, all of them take tracks.
    const layers = (this.layers.get(drawing) ?? every) & every;
    return { aim: AIMS.find((aim) => aim === stored) ?? 'balanced', layers: layers === 0 ? every : layers };
  }

  keep(drawing: string, { aim, layers }: AutorouteSettings): void {
    localStorage.setItem(STORAGE_KEY, aim);
    this.layers.set(drawing, layers);
  }
}
