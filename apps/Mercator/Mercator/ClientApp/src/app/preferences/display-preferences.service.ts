import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { SPARK_AUTH_STATE, sparkSignedIn } from '@mintplayer/ng-spark';
import { DEFAULT_LENGTH_UNIT, isLengthUnit, type LengthUnit, type ReadoutAngleUnit } from '@mintplayer/mercator-core';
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

/** The angle units a user can keep (units D24); gon is the Belgian default. */
export const ANGLE_UNIT_CHOICES: readonly ReadoutAngleUnit[] = ['gon', 'deg', 'dms'];
export const DEFAULT_ANGLE_UNIT: ReadoutAngleUnit = 'gon';

/** The length unit the server answered, or metres. */
export function lengthUnitOf(raw: unknown): LengthUnit {
  const value = ((raw ?? {}) as { lengthUnit?: unknown }).lengthUnit;
  return isLengthUnit(value) ? value : DEFAULT_LENGTH_UNIT;
}

/** The angle unit the server answered, or gon. */
export function angleUnitOf(raw: unknown): ReadoutAngleUnit {
  const value = ((raw ?? {}) as { angleUnit?: unknown }).angleUnit;
  return ANGLE_UNIT_CHOICES.find((unit) => unit === value) ?? DEFAULT_ANGLE_UNIT;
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

  /** The unit every length and coordinate is typed and shown in (units D21, D24). Never reaches a drawing (D25). */
  readonly lengthUnit = signal<LengthUnit>(DEFAULT_LENGTH_UNIT);

  /** The unit angles are typed and shown in (D24). */
  readonly angleUnit = signal<ReadoutAngleUnit>(DEFAULT_ANGLE_UNIT);

  constructor() {
    effect(() => {
      this.signedIn();
      untracked(() => void this.reload());
    });
    if (this.channel !== null) this.channel.onmessage = () => void this.reload();
  }

  /** Loads the caller's choices: a visitor's are the defaults, and so are those of a failed load. */
  async reload(): Promise<void> {
    const load = ++this.loads;
    let raw: unknown = null;
    if (this.signedIn()) {
      try {
        raw = await firstValueFrom(this.http.get(SETTINGS_URL));
      } catch {
        raw = null;
      }
    }
    if (load === this.loads) this.apply(raw);
  }

  /** Stores how lines show their weights, then tells every other tab. Rejects when the server refuses. */
  async saveLineWeights(display: LineWeightDisplay): Promise<void> {
    await this.save({ lineWeightDisplay: display });
  }

  /** Stores the length unit (D24), then tells every other tab. Rejects when the server refuses. */
  async setLengthUnit(unit: LengthUnit): Promise<void> {
    await this.save({ lengthUnit: unit });
  }

  /** Stores the angle unit (D24), then tells every other tab. Rejects when the server refuses. */
  async setAngleUnit(unit: ReadoutAngleUnit): Promise<void> {
    await this.save({ angleUnit: unit });
  }

  private async save(change: Record<string, string>): Promise<void> {
    const saved = await firstValueFrom(this.http.put(SETTINGS_URL, change));
    this.loads++;
    this.apply(saved);
    this.channel?.postMessage('saved');
  }

  private apply(raw: unknown): void {
    this.lineWeights.set(lineWeightsOf(raw));
    this.lengthUnit.set(lengthUnitOf(raw));
    this.angleUnit.set(angleUnitOf(raw));
  }
}
