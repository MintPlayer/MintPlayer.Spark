import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { SPARK_AUTH_STATE, sparkSignedIn } from '@mintplayer/ng-spark';
import { DEFAULT_LINE_WEIGHT_DISPLAY, LINE_WEIGHT_DISPLAYS, type LineWeightDisplay } from '@mintplayer/mercator-render';
import { firstValueFrom } from 'rxjs';

/** The channel an open editor listens on, so a choice on the Display page reaches it (styles PRD D55). */
export const DISPLAY_CHANNEL = 'mercator-display';

const SETTINGS_URL = '/api/mercator/settings';

/** What the server answers, whatever shape a newer or older server gives it: anything off is the default. */
export function lineWeightsOf(raw: unknown): LineWeightDisplay {
  const value = ((raw ?? {}) as { lineWeightDisplay?: unknown }).lineWeightDisplay;
  return LINE_WEIGHT_DISPLAYS.find((display) => display === value) ?? DEFAULT_LINE_WEIGHT_DISPLAY;
}

/**
 * How whoever is using the app sees their drawings (styles PRD D55): kept in their settings, so it follows them to every
 * device. Shared by the Display page and the editor. A visitor has the default; a signed-in user's choice is loaded again
 * when the caller changes, and when another tab saves.
 */
@Injectable({ providedIn: 'root' })
export class DisplayPreferencesService {
  private readonly http = inject(HttpClient);
  private readonly authState = inject(SPARK_AUTH_STATE, { optional: true });
  private readonly channel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DISPLAY_CHANNEL);
  private readonly signedIn = computed(() => sparkSignedIn(this.authState?.()));
  private loads = 0;

  /** How lines show their weights. */
  readonly lineWeights = signal<LineWeightDisplay>(DEFAULT_LINE_WEIGHT_DISPLAY);

  constructor() {
    effect(() => {
      this.signedIn();
      untracked(() => void this.reload());
    });
    if (this.channel !== null) this.channel.onmessage = () => void this.reload();
  }

  /** Loads the caller's choice: a visitor's is the default, and so is that of a failed load. */
  async reload(): Promise<void> {
    const load = ++this.loads;
    let next = DEFAULT_LINE_WEIGHT_DISPLAY;
    if (this.signedIn()) {
      try {
        next = lineWeightsOf(await firstValueFrom(this.http.get(SETTINGS_URL)));
      } catch {
        next = DEFAULT_LINE_WEIGHT_DISPLAY;
      }
    }
    if (load === this.loads) this.lineWeights.set(next);
  }

  /** Stores how lines show their weights, then tells every other tab. Rejects when the server refuses. */
  async saveLineWeights(display: LineWeightDisplay): Promise<void> {
    const saved = lineWeightsOf(await firstValueFrom(this.http.put(SETTINGS_URL, { lineWeightDisplay: display })));
    this.loads++;
    this.lineWeights.set(saved);
    this.channel?.postMessage('saved');
  }
}
