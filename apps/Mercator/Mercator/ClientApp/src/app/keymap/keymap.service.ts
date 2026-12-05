import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { SPARK_AUTH_STATE, sparkSignedIn } from '@mintplayer/ng-spark';
import { DEFAULT_PRESET, resolve, type Change, type Keymap, type Platform, type Preset } from '@mintplayer/mercator-core';
import { firstValueFrom } from 'rxjs';
import { VIEWER_COMMANDS } from '../viewer/viewer-commands';

/** The channel an open editor listens on, so a save in the settings page reaches it (docs/mercator_shortcuts_PRD.md §4.7). */
export const KEYMAP_CHANNEL = 'mercator-keymap';

const SETTINGS_URL = '/api/mercator/settings';

/** A user's keyboard settings: a preset, and the diff over it (D13). */
export interface KeymapSettings {
  readonly preset: Preset['id'];
  readonly changes: readonly Change[];
}

const DEFAULT_SETTINGS: KeymapSettings = { preset: DEFAULT_PRESET, changes: [] };

/** The platform the keys are shown and mapped for (D6, D7). */
export function detectPlatform(nav: { readonly userAgentData?: { readonly platform?: string }; readonly platform?: string }): Platform {
  const name = nav.userAgentData?.platform ?? nav.platform ?? '';
  if (/mac|iphone|ipad|ipod/i.test(name)) return 'mac';
  if (/win/i.test(name)) return 'windows';
  return 'linux';
}

/** What the server answers, whatever shape a newer or older server gives it: anything off is the default. */
export function settingsOf(raw: unknown): KeymapSettings {
  const body = (raw ?? {}) as { shortcutPreset?: unknown; shortcutChanges?: unknown };
  const preset = body.shortcutPreset === 'autocad' || body.shortcutPreset === 'pythagoras' ? body.shortcutPreset : DEFAULT_PRESET;
  const changes = Array.isArray(body.shortcutChanges) ? body.shortcutChanges.filter(isChange) : [];
  return { preset, changes };
}

function isChange(value: unknown): value is Change {
  const c = value as Partial<Change> | null;
  return (
    c !== null &&
    typeof c === 'object' &&
    typeof c.command === 'string' &&
    typeof c.value === 'string' &&
    (c.kind === 'key' || c.kind === 'alias' || c.kind === 'gesture') &&
    (c.op === 'add' || c.op === 'remove')
  );
}

/**
 * The keyboard settings of whoever is using the app, and the {@link Keymap} they give (PRD §4.7). Shared by the settings
 * page and the editor. A visitor has the default preset with nothing stored (D25); a signed-in user's settings are loaded
 * again when the caller changes, and when another tab saves.
 */
@Injectable({ providedIn: 'root' })
export class KeymapService {
  private readonly http = inject(HttpClient);
  private readonly authState = inject(SPARK_AUTH_STATE, { optional: true });
  private readonly channel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(KEYMAP_CHANNEL);
  private readonly signedIn = computed(() => sparkSignedIn(this.authState?.()));
  private loads = 0;

  /** Detected once: 'mac' | 'windows' | 'linux'. */
  readonly platform: Platform = detectPlatform(typeof navigator === 'undefined' ? {} : (navigator as never));
  readonly settings = signal<KeymapSettings>(DEFAULT_SETTINGS);
  /** The effective bindings of every command of the catalogue, for the platform. */
  readonly keymap = computed<Keymap>(() => {
    const { preset, changes } = this.settings();
    return resolve({
      commands: VIEWER_COMMANDS.map(({ id, aliases }) => ({ id, aliases })),
      preset,
      changes,
      platform: this.platform,
    });
  });

  constructor() {
    effect(() => {
      this.signedIn();
      untracked(() => void this.reload());
    });
    if (this.channel !== null) this.channel.onmessage = () => void this.reload();
  }

  /** Loads the caller's settings: a visitor's are the default, and so are those of a failed load. */
  async reload(): Promise<void> {
    const load = ++this.loads;
    let next = DEFAULT_SETTINGS;
    if (this.signedIn()) {
      try {
        next = settingsOf(await firstValueFrom(this.http.get(SETTINGS_URL)));
      } catch {
        next = DEFAULT_SETTINGS;
      }
    }
    if (load === this.loads) this.settings.set(next);
  }

  /** Stores the preset with the diff over it, then tells every other tab. Rejects when the server refuses. */
  async save(preset: Preset['id'], changes: readonly Change[]): Promise<void> {
    const saved = settingsOf(await firstValueFrom(this.http.put(SETTINGS_URL, { shortcutPreset: preset, shortcutChanges: changes })));
    this.loads++;
    this.settings.set(saved);
    this.channel?.postMessage('saved');
  }
}
