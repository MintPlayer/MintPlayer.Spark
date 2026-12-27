import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { apply } from '@mintplayer/music-model';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { opsTo, songOf, type StoredSong } from './song-content';
import { songUrl } from './song-session';
import { SongStore } from './song-store';

interface Version {
  readonly key: string;
  readonly name: string;
  readonly by: string | null;
  readonly atUtc: string;
  readonly bars: number;
  readonly tracks: number;
}

/**
 * The song's named versions (D45): keep it as it is, go back to one, delete one. Going back is an edit like any other, so it needs the tracks to be
 * free, the others see it at once, and Undo takes it back. It sits in the page that provides the SongStore.
 */
@Component({
  selector: 'app-versions-dialog',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective,
    TranslateKeyPipe,
  ],
  templateUrl: './versions-dialog.component.html',
  styleUrl: './versions-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VersionsDialogComponent {
  readonly open = model(false);
  readonly songKey = input.required<string>();

  private readonly http = inject(HttpClient);
  private readonly language = inject(SparkLanguageService);
  protected readonly store = inject(SongStore);
  protected readonly colors = Color;

  protected readonly versions = signal<readonly Version[] | null>(null);
  protected readonly name = signal('');
  protected readonly busy = signal(false);
  /** The version whose Delete was pressed once: there is no way back, so it is asked again. */
  protected readonly sure = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  private readonly url = computed(() => `${songUrl(this.songKey())}/versions`);
  private readonly dates = computed(() => new Intl.DateTimeFormat(this.language.language(), { dateStyle: 'medium', timeStyle: 'short' }));

  constructor() {
    effect(() => {
      const isOpen = this.open();
      this.url();
      untracked(() => {
        this.message.set(null);
        this.name.set('');
        this.versions.set(null);
        this.sure.set(null);
        if (isOpen) void this.act(() => this.load());
      });
    });
  }

  protected when(version: Version): string {
    return this.dates().format(new Date(version.atUtc));
  }

  private async load(): Promise<void> {
    this.versions.set(await firstValueFrom(this.http.get<Version[]>(this.url())));
  }

  private async act(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    try {
      await action();
    } catch (error) {
      console.error('A version could not be used:', error);
      const code = error instanceof HttpErrorResponse ? (error.error as { code?: unknown } | null)?.code : undefined;
      const other = this.language.t('app.versions.failed');
      this.message.set(typeof code === 'string' ? this.language.t(`songs.errors.${code}`, other) : other);
    } finally {
      this.busy.set(false);
    }
  }

  protected keep(): Promise<void> {
    return this.act(async () => {
      // The server keeps what it has.
      if (!(await this.store.whenSaved())) {
        this.message.set(this.language.t('app.versions.failed'));
        return;
      }
      await firstValueFrom(this.http.post(this.url(), { name: this.name() }));
      this.name.set('');
      await this.load();
    });
  }

  protected goBack(version: Version): Promise<void> {
    return this.act(async () => {
      const stored = await firstValueFrom(this.http.get<StoredSong>(`${this.url()}/${encodeURIComponent(version.key)}`));
      const then = songOf(stored);
      let isSame = false;
      const done = await this.store.run(this.language.t('app.versions.undo'), (song) => {
        const ops = opsTo(song, then, apply);
        isSame = ops.length === 0;
        return ops;
      });
      if (done) this.open.set(false);
      else this.message.set(this.language.t(isSame ? 'app.versions.same' : 'app.versions.busy'));
    });
  }

  protected async remove(version: Version): Promise<void> {
    if (this.sure() !== version.key) {
      this.sure.set(version.key);
      return;
    }
    this.sure.set(null);
    return this.act(async () => {
      await firstValueFrom(this.http.delete(`${this.url()}/${encodeURIComponent(version.key)}`));
      await this.load();
    });
  }
}
