import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsInputGroupComponent } from '@mintplayer/ng-bootstrap/input-group';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { firstValueFrom } from 'rxjs';

/** A snapshot as the server lists it (PRD §5.44), newest first. */
export interface SnapshotRow {
  id: string;
  name: string;
  createdAt: string;
  /** Taken by a restore, not by the user. */
  automatic: boolean;
  bytes: number;
}

interface SnapshotList {
  snapshots: SnapshotRow[];
  maxSnapshots: number;
}

/** What a row is waiting to be asked about. */
type Pending = { kind: 'restore' | 'delete'; id: string } | { kind: 'rename'; id: string; name: string };

/** A size as people read it: bytes, KB or MB. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A drawing's snapshots (D35, PRD §5.44): the list (name, date, size, whether a restore took it), Take, Rename, Restore
 * (after a confirmation) and Delete. The page saves before it opens this, as a snapshot is taken of the stored drawing.
 * A restore closes the dialog and tells the page, which opens the drawing again.
 */
@Component({
  selector: 'app-snapshots-dialog',
  imports: [
    BsAlertComponent,
    BsButtonTypeDirective,
    BsFormComponent, BsFormControlDirective,
    BsInputGroupComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsTableComponent,
    DatePipe,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './snapshots-dialog.component.html',
  styleUrl: './snapshots-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SnapshotsDialogComponent {
  private readonly http = inject(HttpClient);
  private readonly destroyed = inject(DestroyRef);

  readonly open = model(false);
  /** The drawing's key. */
  readonly key = input.required<string>();
  /** This tab's name: the server refuses a take or a restore while another tab holds the editing lease (D4). */
  readonly origin = input.required<string>();
  /** A snapshot was restored. */
  readonly restored = output<void>();

  protected readonly colors = Color;
  protected readonly size = sizeLabel;
  protected readonly snapshots = signal<readonly SnapshotRow[]>([]);
  protected readonly max = signal(0);
  protected readonly busy = signal(false);
  /** The translation key of the last refusal, or null. */
  protected readonly error = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly pending = signal<Pending | null>(null);
  protected readonly full = computed(() => this.max() > 0 && this.snapshots().length >= this.max());

  private alive = true;

  constructor() {
    this.destroyed.onDestroy(() => (this.alive = false));
    // Each opening reads the list again.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.name.set('');
        this.pending.set(null);
        this.error.set(null);
        void this.run(async () => this.apply(await this.get()));
      });
    });
  }

  private get url(): string {
    return `/api/mercator/drawings/${encodeURIComponent(this.key())}/snapshots`;
  }

  private get(): Promise<SnapshotList> {
    return firstValueFrom(this.http.get<SnapshotList>(this.url));
  }

  private apply(list: SnapshotList): void {
    this.snapshots.set(list.snapshots);
    this.max.set(list.maxSnapshots);
  }

  /** Runs a call with the dialog busy, and turns a refusal into a message the user reads. */
  private async run(call: () => Promise<void>): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await call();
      return true;
    } catch (failure) {
      const code = failure instanceof HttpErrorResponse ? (failure.error as { code?: string } | null)?.code : undefined;
      this.error.set(
        code === 'quota.snapshots'
          ? 'app.snapshotsErrorCap'
          : code === 'quota.storage'
            ? 'app.snapshotsErrorStorage'
            : code === 'lease'
              ? 'app.snapshotsErrorLease'
              : 'app.snapshotsError',
      );
      return false;
    } finally {
      if (this.alive) this.busy.set(false);
    }
  }

  protected async take(): Promise<void> {
    const name = this.name().trim();
    const done = await this.run(async () =>
      this.apply(await firstValueFrom(this.http.post<SnapshotList>(this.url, { name: name === '' ? null : name, origin: this.origin() }))),
    );
    if (done) this.name.set('');
  }

  protected ask(pending: Pending): void {
    this.error.set(null);
    this.pending.set(pending);
  }

  protected rename(row: SnapshotRow): void {
    this.ask({ kind: 'rename', id: row.id, name: row.name });
  }

  protected renameDraft(name: string): void {
    const pending = this.pending();
    if (pending?.kind === 'rename') this.pending.set({ ...pending, name });
  }

  protected async confirm(): Promise<void> {
    const pending = this.pending();
    if (pending === null) return;
    const url = `${this.url}/${encodeURIComponent(pending.id)}`;
    const done = await this.run(async () => {
      if (pending.kind === 'rename') this.apply(await firstValueFrom(this.http.put<SnapshotList>(url, { name: pending.name })));
      else if (pending.kind === 'delete') {
        await firstValueFrom(this.http.delete(url));
        this.apply(await this.get());
      } else await firstValueFrom(this.http.post<SnapshotList>(`${url}/restore`, { origin: this.origin() }));
    });
    if (!done) return;
    this.pending.set(null);
    if (pending.kind === 'restore') {
      this.open.set(false);
      this.restored.emit();
    }
  }

  protected isPending(row: SnapshotRow, kind: Pending['kind']): boolean {
    const pending = this.pending();
    return pending?.id === row.id && pending.kind === kind;
  }

  protected draftName(): string {
    const pending = this.pending();
    return pending?.kind === 'rename' ? pending.name : '';
  }
}
