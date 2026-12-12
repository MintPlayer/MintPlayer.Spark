import { HttpClient } from '@angular/common/http';
import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { firstValueFrom } from 'rxjs';

/** The channel every open tab listens on, so a save in one reaches the others. */
export const SETTINGS_CHANNEL = 'mercator-settings';

const SETTINGS_URL = '/api/mercator/settings';

/**
 * Whether the settings are there. Until they are, nothing may be saved over them: a failed load looks like "no changes"
 * otherwise, and the next save throws the user's away (docs/mercator_tool_customization_PRD.md D15).
 */
export type SettingsStatus = 'loading' | 'loaded' | 'failed';

/**
 * What the server keeps for whoever is using the app, as it answers it. The keyboard and the tool windows read their part
 * of it and save theirs. A visitor has none, and theirs count as loaded. A signed-in user's are loaded when the account is
 * known, again when another tab saves, and again when a browser that could not reach the server is online.
 */
@Injectable({ providedIn: 'root' })
export class UserSettingsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(SparkAuthService);
  private readonly channel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(SETTINGS_CHANNEL);
  private readonly state = signal<{ readonly status: SettingsStatus; readonly stored: unknown }>({ status: 'loading', stored: null });
  private loads = 0;
  private loadedFor: string | null | undefined;

  /** Whose settings these are: a user name, null for a visitor, or undefined while that is not known yet. */
  readonly account = computed<string | null | undefined>(() => {
    if (!this.auth.settled()) return undefined;
    const user = this.auth.user();
    return user?.isAuthenticated ? user.userName : null;
  });
  readonly signedIn = computed(() => typeof this.account() === 'string');
  readonly status = computed(() => this.state().status);
  /** The server's answer, or null without one. Its readers trust none of it. */
  readonly stored = computed(() => this.state().stored);

  constructor() {
    effect(() => {
      this.account();
      untracked(() => void this.reload());
    });
    if (this.channel !== null) this.channel.onmessage = () => void this.reload();
    const online = (): void => {
      if (this.status() === 'failed') void this.reload();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', online);
      inject(DestroyRef).onDestroy(() => window.removeEventListener('online', online));
    }
  }

  /** Loads them. Those there already stay while it loads, and when it fails. */
  async reload(): Promise<void> {
    const load = ++this.loads;
    const account = this.account();
    const there = this.status() === 'loaded' && account === this.loadedFor;
    if (account === undefined || account === null) {
      this.loadedFor = account;
      this.state.set({ status: account === null ? 'loaded' : 'loading', stored: null });
      return;
    }
    if (!there) this.state.set({ status: 'loading', stored: null });
    try {
      const stored = await firstValueFrom(this.http.get<unknown>(SETTINGS_URL));
      if (load !== this.loads) return;
      this.loadedFor = account;
      this.state.set({ status: 'loaded', stored });
    } catch {
      if (load === this.loads && !there) this.state.set({ status: 'failed', stored: null });
    }
  }

  /**
   * Stores these members and leaves the others as they are, then tells every other tab. Rejects when the server refuses,
   * and when the settings are not there: what would be saved was then made without knowing them.
   */
  async save(change: Readonly<Record<string, unknown>>): Promise<void> {
    if (this.status() !== 'loaded') throw new Error('The settings are not loaded.');
    const account = this.account();
    const stored = await firstValueFrom(this.http.put<unknown>(SETTINGS_URL, change));
    this.channel?.postMessage('saved');
    if (account !== this.account()) return;
    this.loads++;
    this.state.set({ status: 'loaded', stored });
  }
}
