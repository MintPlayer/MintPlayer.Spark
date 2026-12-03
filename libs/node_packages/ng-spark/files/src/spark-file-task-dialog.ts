import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  type ComponentRef,
  computed,
  createComponent,
  DestroyRef,
  EnvironmentInjector,
  inject,
  Injectable,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFileUploadComponent, FileUpload } from '@mintplayer/ng-bootstrap/file-upload';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkProgress } from './spark-progress';
import { SparkProgressComponent } from './spark-progress.component';

/** What a file task gets besides its file: the cancel, and where it reports its phases. */
export interface SparkFileTaskContext {
  /** Aborted when the user cancels. The task stops, removes what it made, and rejects. */
  readonly signal: AbortSignal;
  /** Shows the task's phases in the dialog; call it once with the task's `SparkProgress`. */
  progress(progress: SparkProgress): void;
}

/** A long task on one file the user chooses, such as importing a drawing (docs/mercator_PRD.md §5.26). */
export interface SparkFileTask<T> {
  /** The dialog's title, translated by the caller. */
  readonly title: string;
  /** A line above the file input, translated by the caller: what the file becomes, or the storage left. */
  readonly message?: string;
  /** The file input's `accept`, e.g. `.dwg,.dxf`. */
  readonly accept?: string;
  /**
   * Runs on the chosen file. Its value answers {@link SparkFileTaskDialogService.open}. A rejection shows its message in
   * the dialog, which stays open for another file; after a cancel it answers {@link SparkFileTaskCancelled}.
   */
  run(file: File, context: SparkFileTaskContext): Promise<T>;
}

/** The user closed the dialog: no file, or the task was cancelled and cleaned up. */
export class SparkFileTaskCancelled extends Error {
  constructor() {
    super('The file task was cancelled.');
    this.name = 'SparkFileTaskCancelled';
  }
}

interface OpenTask {
  readonly task: SparkFileTask<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

/**
 * A modal that asks for one file, runs a task on it with its progress, and can cancel it (docs/mercator_PRD.md §5.26).
 * It is the browser's half of a server action that needs a file worked on in the browser: the app's client method
 * (`withClientMethods`) opens it, and the task's value is the method's answer.
 *
 * The dialog mounts itself on `document.body` the first time it is needed, as the secret dialog does, so an app places
 * nothing in its templates. One task is open at a time.
 *
 * - A failure leaves the dialog open with the error, so the user can choose another file or cancel.
 * - A cancel aborts the task's signal and waits for the task to settle, so whatever the task made is removed before the
 *   dialog answers. A task that finished as it was cancelled answers its value: what it made is complete.
 */
@Injectable({ providedIn: 'root' })
export class SparkFileTaskDialogService {
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly open$ = signal<OpenTask | null>(null);
  private readonly running$ = signal(false);
  private readonly cancelling$ = signal(false);
  private readonly progress$ = signal<SparkProgress | null>(null);
  private readonly error$ = signal<string | null>(null);
  private readonly fileName$ = signal<string | null>(null);
  private abort: AbortController | null = null;
  private dialog: ComponentRef<SparkFileTaskModalComponent> | null = null;

  /** The task the dialog is open for, else null. */
  readonly task = computed(() => this.open$()?.task ?? null);
  /** Whether the task is running on a chosen file. */
  readonly running = this.running$.asReadonly();
  /** Whether a cancel is waiting for the task to clean up. */
  readonly cancelling = this.cancelling$.asReadonly();
  /** The running task's phases. */
  readonly progress = this.progress$.asReadonly();
  /** The last failure's message, shown until another file is chosen. */
  readonly error = this.error$.asReadonly();
  /** The chosen file's name while the task runs. */
  readonly fileName = this.fileName$.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.dialog?.destroy();
      this.dialog = null;
    });
  }

  /** Opens the dialog for `task`. Answers the task's value, or rejects with {@link SparkFileTaskCancelled}. */
  open<T>(task: SparkFileTask<T>): Promise<T> {
    if (!this.browser) return Promise.reject(new SparkFileTaskCancelled());
    if (this.open$()) return Promise.reject(new Error('A file task is already open.'));
    this.mount();
    return new Promise<T>((resolve, reject) => {
      this.reset();
      this.open$.set({ task, resolve: resolve as (value: unknown) => void, reject });
    });
  }

  /** Runs the open task on `file`. */
  async start(file: File): Promise<void> {
    const open = this.open$();
    if (!open || this.abort) return;
    const abort = (this.abort = new AbortController());
    this.error$.set(null);
    this.fileName$.set(file.name);
    this.running$.set(true);
    try {
      const value = await open.task.run(file, { signal: abort.signal, progress: progress => this.progress$.set(progress) });
      this.close();
      open.resolve(value);
    } catch (error) {
      if (abort.signal.aborted) {
        this.close();
        open.reject(new SparkFileTaskCancelled());
      } else {
        this.running$.set(false);
        this.progress$.set(null);
        this.fileName$.set(null);
        this.error$.set(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (this.abort === abort) this.abort = null;
    }
  }

  /** Cancels: at once without a running task, else once the task has stopped. */
  cancel(): void {
    const open = this.open$();
    if (!open) return;
    if (this.abort) {
      this.cancelling$.set(true);
      this.abort.abort();
      return;
    }
    this.close();
    open.reject(new SparkFileTaskCancelled());
  }

  private close(): void {
    this.open$.set(null);
    this.reset();
  }

  private reset(): void {
    this.running$.set(false);
    this.cancelling$.set(false);
    this.progress$.set(null);
    this.error$.set(null);
    this.fileName$.set(null);
  }

  private mount(): void {
    if (this.dialog) return;
    const ref = createComponent(SparkFileTaskModalComponent, { environmentInjector: this.injector });
    this.appRef.attachView(ref.hostView);
    this.document.body.appendChild(ref.location.nativeElement);
    this.dialog = ref;
  }
}

@Component({
  selector: 'spark-file-task-modal',
  imports: [
    BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective, BsButtonTypeDirective, BsFileUploadComponent,
    SparkProgressComponent, TranslateKeyPipe,
  ],
  template: `
    <bs-modal [open]="isOpen()" (openChange)="!$event && dialog.cancel()" [closeOnBackdrop]="false"
              [closeOnEscape]="!dialog.running()" [closeButton]="!dialog.running()">
      <ng-container *bsModalHeader>{{ dialog.task()?.title }}</ng-container>
      @if (dialog.task(); as task) {
        <div class="spark-file-task" [attr.data-spark-file-task]="dialog.running() ? 'running' : 'choosing'">
          @if (task.message) {
            <p class="spark-file-task-message">{{ task.message }}</p>
          }
          @if (dialog.running()) {
            <div class="spark-file-task-name">{{ dialog.fileName() }}</div>
            @if (dialog.progress(); as progress) {
              <spark-progress class="mt-2" [progress]="progress" />
            }
          } @else {
            <bs-file-upload class="spark-file-task-drop" [(files)]="dropped" [accept]="task.accept ?? null" [multiple]="false"
                            [dropFilesCaption]="'files.drop' | t" [browseFilesCaption]="'files.choose' | t"
                            [label]="'files.choose' | t" [inputLabel]="'files.choose' | t"
                            (filesDropped)="chosen($event)" />
          }
          @if (dialog.error(); as error) {
            <div class="small text-danger mt-2 spark-file-task-error" role="alert">{{ error }}</div>
          }
        </div>
      }
      <ng-container *bsModalFooter>
        <button type="button" class="spark-file-task-cancel" [color]="colors.secondary" [disabled]="dialog.cancelling()"
                (click)="dialog.cancel()">{{ 'common.cancel' | t }}</button>
      </ng-container>
    </bs-modal>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SparkFileTaskModalComponent {
  protected readonly dialog = inject(SparkFileTaskDialogService);
  protected readonly colors = Color;
  protected readonly isOpen = computed(() => this.dialog.task() !== null);
  protected readonly dropped = signal<FileUpload[]>([]);

  protected chosen(batch: FileUpload[]): void {
    this.dropped.set([]);
    const file = batch[0]?.file;
    if (file) void this.dialog.start(file);
  }
}
