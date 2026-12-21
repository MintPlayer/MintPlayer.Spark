import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { describeRefusal } from '../import/refusal';
import type { CodeFeatureRow, CodeLibrary } from './code-rows';

const API = '/api/mercator/code-libraries';

/** The code libraries a survey can be read with (docs/mercator_surveying_PRD.md D13): the user's own, then the starters. */
@Injectable({ providedIn: 'root' })
export class CodeLibrariesService {
  private readonly http = inject(HttpClient);
  private readonly lang = inject(SparkLanguageService);
  private readonly all = signal<readonly CodeLibrary[]>([]);
  readonly libraries = this.all.asReadonly();
  readonly state = signal<'none' | 'loading' | 'ready' | 'failed'>('none');
  private pending: Promise<void> | null = null;

  /** Lists them, again perhaps: another tab may have changed one. Calls share one run. */
  load(): Promise<void> {
    this.pending ??= this.list().finally(() => (this.pending = null));
    return this.pending;
  }

  /** A library that was made just now, among the others: nobody has to wait for a new list. */
  hold(made: CodeLibrary): void {
    this.all.update((all) => [made, ...all.filter(({ id }) => id !== made.id)]);
  }

  /** Adds codes to a library of the user's. Answers why not, or null when it was done. */
  async add(library: string, features: readonly CodeFeatureRow[]): Promise<string | null> {
    try {
      const changed = await firstValueFrom(this.http.post<CodeLibrary>(`${API}/features`, { library, features }));
      this.all.update((all) => all.map((held) => (held.id === changed.id ? changed : held)));
      return null;
    } catch (error) {
      return describeRefusal(error, (key, fallback) => this.lang.t(key, fallback));
    }
  }

  private async list(): Promise<void> {
    // What is there stays in use until the new list is.
    if (this.state() !== 'ready') this.state.set('loading');
    try {
      this.all.set((await firstValueFrom(this.http.get<{ libraries: CodeLibrary[] }>(API))).libraries);
      this.state.set('ready');
    } catch (error) {
      console.error('[mercator] the code libraries could not be listed.', error);
      if (this.state() !== 'ready') this.state.set('failed');
    }
  }
}
