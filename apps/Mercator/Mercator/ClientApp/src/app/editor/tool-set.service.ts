import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { diffTree, isNodeChanged, resetNode, resolveTree, type TreeChange } from '@mintplayer/preset-diff';
import { UserSettingsService } from '../preferences/user-settings.service';
import { DEFAULT_TOOL_SET, toolSetOf, type ToolData, type ToolSetId, type ToolTree } from './tool-presets';

/** How long after the last change it is saved (docs/mercator_tool_customization_PRD.md D19). */
export const SAVE_DELAY = 1000;

export type ToolChange = TreeChange<ToolData>;

/** A tool set, and the user's diff over it. */
export interface ToolSetChoice {
  readonly set: ToolSetId;
  readonly changes: readonly ToolChange[];
}

/** What the server answers, whatever shape a newer or older one gives it: anything off is left out, and its nulls too. */
export function toolSetChoiceOf(stored: unknown): ToolSetChoice {
  const { toolPreset, toolChanges } = (stored ?? {}) as { toolPreset?: unknown; toolChanges?: unknown };
  const changes = (Array.isArray(toolChanges) ? toolChanges : []).flatMap((change: unknown): ToolChange[] => {
    const { op, id, parent, after, before, data } = (change ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string') return [];
    const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
    const { name, command, flyout } = (data ?? {}) as Record<string, unknown>;
    const own: ToolData = {
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof command === 'string' ? { command } : {}),
      ...(flyout === true ? { flyout } : {}),
    };
    const hasData = Object.keys(own).length > 0;
    switch (op) {
      case 'remove':
        return [{ op, id }];
      case 'place':
        return [{ op, id, parent: text(parent), after: text(after), before: text(before), ...(hasData ? { data: own } : {}) }];
      case 'set':
        return hasData ? [{ op, id, data: own }] : [];
      default:
        return [];
    }
  });
  return { set: toolSetOf(toolPreset).id, changes };
}

const sameChoice = (a: ToolSetChoice, b: ToolSetChoice): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The tool windows of whoever is using the app: a tool set with the user's changes over it (D4). A change is kept on the
 * screen at once and saved a second after the last one (D19). A visitor, and a user whose settings could not be loaded,
 * have the default set and change nothing (D15, SC20, SC21).
 */
@Injectable({ providedIn: 'root' })
export class ToolSetService {
  private readonly settings = inject(UserSettingsService);
  private readonly choice = signal<ToolSetChoice>({ set: DEFAULT_TOOL_SET, changes: [] }, { equal: sameChoice });
  private readonly resolved = computed(() => resolveTree(toolSetOf(this.choice().set).tree, this.choice().changes));
  /** Whether the choice on the screen is not saved yet. */
  private dirty = false;
  private saving = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly status = this.settings.status;
  readonly set = computed(() => this.choice().set);
  /** The windows as the user has them, in the Windows menu's order. */
  readonly tree = computed<ToolTree>(() => this.resolved().tree);
  /** Whether the user changed anything of their set. */
  readonly changed = computed(() => this.choice().changes.length > 0);
  /** Whether the windows can be changed: somebody is signed in, and their settings are there. */
  readonly canCustomize = computed(() => this.settings.signedIn() && this.status() === 'loaded');
  readonly saveState = signal<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  constructor() {
    // Another account's changes are not this one's to save.
    effect(() => {
      this.settings.account();
      untracked(() => {
        clearTimeout(this.timer);
        this.dirty = false;
        this.saveState.set('idle');
      });
    });
    // What was loaded, or saved in another tab, unless this tab has something newer (the last save wins).
    effect(() => {
      const stored = toolSetChoiceOf(this.settings.stored());
      if (this.dirty || this.saving) return;
      untracked(() => this.choice.set(stored));
    });
    if (typeof document !== 'undefined') {
      const hidden = (): void => {
        if (document.visibilityState === 'hidden') void this.flush();
      };
      document.addEventListener('visibilitychange', hidden);
      inject(DestroyRef).onDestroy(() => {
        document.removeEventListener('visibilitychange', hidden);
        clearTimeout(this.timer);
      });
    }
  }

  reload(): Promise<void> {
    return this.settings.reload();
  }

  /** Whether a window's inside differs from its set's. One of the user's own does once something stands in it. */
  isWindowChanged(pane: string): boolean {
    return isNodeChanged(toolSetOf(this.set()).tree, this.tree(), pane);
  }

  /** The user's windows after a change. What is stored is the difference with the set, so a change taken back leaves none. */
  change(tree: ToolTree): void {
    const { set } = this.choice();
    this.take({ set, changes: diffTree(toolSetOf(set).tree, tree, { unused: this.resolved().unused }) });
  }

  /** A window's inside as its set has it. */
  resetWindow(pane: string): void {
    this.change(resetNode(toolSetOf(this.set()).tree, this.tree(), pane));
  }

  /** Another set, or the same one, without any change over it (D20). */
  choose(set: ToolSetId): Promise<void> {
    this.take({ set, changes: [] });
    return this.flush();
  }

  /**
   * Whether the set can be offered beside a choice made elsewhere, the keyboard preset of the same name (D24): only when it
   * is another one, and nothing of the user's would be lost.
   */
  canOffer(set: ToolSetId): boolean {
    return this.canCustomize() && this.set() !== set && !this.changed();
  }

  /** Saves what is not saved yet, now. Never rejects: `saveState` says how it went. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    // A save that runs looks again when it is done.
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        this.saveState.set('saving');
        const { set, changes } = this.choice();
        await this.settings.save({ toolPreset: set, toolChanges: changes });
        this.saveState.set('saved');
      }
    } catch {
      // It stays on the screen, and goes with the next change (D19).
      this.dirty = true;
      this.saveState.set('failed');
    } finally {
      this.saving = false;
    }
  }

  private take(choice: ToolSetChoice): void {
    if (!this.canCustomize() || sameChoice(choice, this.choice())) return;
    this.choice.set(choice);
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY);
  }
}
