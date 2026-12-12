import { computed, inject, Injectable } from '@angular/core';
import { detectPlatform, isChange, type Change, type Keymap, type Platform } from '@mintplayer/keymap';
import { DEFAULT_PRESET, resolveKeymap, type KeyboardPresetId } from '@mintplayer/mercator-core';
import { UserSettingsService } from '../preferences/user-settings.service';
import { VIEWER_COMMANDS } from '../viewer/viewer-commands';

/** A user's keyboard settings: a preset, and the diff over it (D13). */
export interface KeymapSettings {
  readonly preset: KeyboardPresetId;
  readonly changes: readonly Change[];
}

/** What the server answers, whatever shape a newer or older server gives it: anything off is the default. */
export function settingsOf(raw: unknown): KeymapSettings {
  const body = (raw ?? {}) as { shortcutPreset?: unknown; shortcutChanges?: unknown };
  const preset = body.shortcutPreset === 'autocad' || body.shortcutPreset === 'pythagoras' ? body.shortcutPreset : DEFAULT_PRESET;
  const changes = Array.isArray(body.shortcutChanges) ? body.shortcutChanges.filter(isChange) : [];
  return { preset, changes };
}

/**
 * The keyboard settings of whoever is using the app, and the {@link Keymap} they give (PRD §4.7). Shared by the settings
 * page and the editor. A visitor has the default preset with nothing stored (D25), and so does a user whose settings are
 * not there (yet): `status` says so, and nothing can be saved over them then.
 */
@Injectable({ providedIn: 'root' })
export class KeymapService {
  private readonly user = inject(UserSettingsService);

  /** The platform the keys are shown and mapped for (D6, D7), detected once. */
  readonly platform: Platform = detectPlatform(typeof navigator === 'undefined' ? {} : (navigator as never));
  readonly status = this.user.status;
  /** The same object until it changes: a save of something else, the tool windows say, is none of the keyboard's business. */
  readonly settings = computed<KeymapSettings>(() => settingsOf(this.user.stored()), { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  /** The effective bindings of every command of the catalogue, for the platform. */
  readonly keymap = computed<Keymap>(() => {
    const { preset, changes } = this.settings();
    return resolveKeymap({
      commands: VIEWER_COMMANDS.map(({ id, aliases }) => ({ id, aliases })),
      preset,
      changes,
      platform: this.platform,
    });
  });

  reload(): Promise<void> {
    return this.user.reload();
  }

  /** Stores the preset with the diff over it. Rejects when the server refuses, and while the settings are not loaded. */
  save(preset: KeyboardPresetId, changes: readonly Change[]): Promise<void> {
    return this.user.save({ shortcutPreset: preset, shortcutChanges: changes });
  }

  /**
   * Whether the preset can be offered beside a choice made elsewhere, the tool set of the same name
   * (docs/mercator_tool_customization_PRD.md D24): only when it is another one, and nothing of the user's would be lost.
   */
  canOffer(preset: KeyboardPresetId): boolean {
    const { preset: current, changes } = this.settings();
    return this.user.signedIn() && this.status() === 'loaded' && current !== preset && changes.length === 0;
  }
}
