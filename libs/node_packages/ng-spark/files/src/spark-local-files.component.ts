import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFileUploadComponent, BsFileUploadFileTemplateDirective, FileUpload } from '@mintplayer/ng-bootstrap/file-upload';
import { EntityAttributeDefinition, formatFileSize } from '@mintplayer/ng-spark/models';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { listedBy, localFilesOf, localValueOf, sameLocalFiles, SparkLocalFilesOptions, uploadsOf } from './spark-local-files';

/** The most unreadable paths named; the rest are counted. */
const NAMED = 5;

/**
 * The edit renderer `spark-local-files`: files, and folders with `folders`, that stay in the browser (#928). For an
 * attribute of a type that lives in the browser (`"runsOn": "client"`), whose client actions do the work with the files:
 * nothing is uploaded. The value is a list of `SparkLocalFile`, or null when there are none.
 *
 * Every gesture adds what it brings: a folder's files come in one go, once the folder is read, each with its path. With
 * `listed`, only the files of a folder whose extension is listed get a row; the others are in the value all the same, and
 * counted below the rows. What a folder held that couldn't be read is named. A row's Remove takes its file away, Remove
 * all every file.
 */
@Component({
  selector: 'spark-local-files',
  imports: [BsButtonTypeDirective, BsFileUploadComponent, BsFileUploadFileTemplateDirective, TranslateKeyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <bs-file-upload class="spark-local-files" [(files)]="uploads" [multiple]="true" [folders]="folders()" [accept]="accept()"
                    [listed]="listed()" [dropFilesCaption]="'files.drop' | t" [browseFilesCaption]="'files.chooseMany' | t"
                    [browseFolderCaption]="'files.chooseFolder' | t" [readingFolderCaption]="'files.readingFolder' | t"
                    [label]="'files.drop' | t" [inputLabel]="'files.chooseMany' | t" [folderInputLabel]="'files.chooseFolder' | t"
                    [fileAddedAnnouncement]="addedOne" [filesAddedAnnouncement]="addedMany" [folderAddedAnnouncement]="addedFolder"
                    (filesDropped)="onAdded($event)" (filesUnreadable)="unreadable.set($event)">
      <ng-template bsFileUploadFileTemplate let-upload>
        <div class="d-flex align-items-center gap-2 spark-local-file" [attr.data-file]="upload.path">
          <div class="flex-grow-1 text-break">{{ upload.path }} <span class="text-body-secondary small">{{ size(upload) }}</span></div>
          <button type="button" [color]="colors.danger" class="spark-local-file-remove" (click)="remove(upload)">{{ 'files.remove' | t }}</button>
        </div>
      </ng-template>
    </bs-file-upload>
    @if (kept() > 0) {
      <div class="small text-body-secondary mt-1 spark-local-files-kept">{{ fill('files.notListed', kept()) }}</div>
    }
    @if (unreadable().length > 0) {
      <div class="small text-danger mt-1 spark-local-files-unreadable" role="alert">{{ unreadableText() }}</div>
    }
    @if (uploads().length > 0) {
      <div class="mt-2">
        <button type="button" [color]="colors.secondary" class="spark-local-files-clear" (click)="clear()">{{ 'files.removeAll' | t }}</button>
      </div>
    }
  `,
})
export class SparkLocalFilesComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly value = input<unknown>(null);
  readonly attribute = input<EntityAttributeDefinition | undefined>(undefined);
  readonly options = input<SparkLocalFilesOptions | undefined>(undefined);
  readonly valueChange = input<((value: unknown) => void) | undefined>(undefined);

  protected readonly colors = Color;
  protected readonly uploads = signal<FileUpload[]>([]);
  protected readonly unreadable = signal<string[]>([]);
  protected readonly folders = computed(() => this.options()?.folders === true);
  protected readonly accept = computed(() => this.options()?.accept ?? null);
  protected readonly listed = computed(() => listedBy(this.options()?.listed));
  /** The files that have no row. */
  protected readonly kept = computed(() => {
    const listed = this.listed();
    return listed === null ? 0 : this.uploads().filter(upload => !listed(upload)).length;
  });
  protected readonly unreadableText = computed(() => {
    const paths = this.unreadable();
    const named = paths.slice(0, NAMED).join(', ');
    return this.fill('files.unreadable', paths.length > NAMED ? `${named} (+${paths.length - NAMED})` : named);
  });

  protected readonly addedOne = (name: string): string => this.fill('files.addedOne', name);
  protected readonly addedMany = (count: number): string => this.fill('files.addedMany', count);
  protected readonly addedFolder = (folder: string, count: number): string =>
    count > 0 ? this.fill('files.addedFolder', count, folder) : this.fill('files.emptyFolder', folder);

  /** What this component last wrote; a value that differs came from elsewhere (a reload) and replaces the rows. */
  private lastWritten: unknown = undefined;

  constructor() {
    effect(() => {
      const value = this.value();
      untracked(() => {
        if (this.lastWritten !== undefined && sameLocalFiles(value, this.lastWritten)) return;
        this.lastWritten = value;
        this.uploads.set(uploadsOf(localFilesOf(value)));
        this.unreadable.set([]);
      });
    });
  }

  /** One gesture's files, listed or not. The two-way `files` may have taken them already. */
  protected onAdded(added: FileUpload[]): void {
    this.uploads.update(current => (added.every(upload => current.includes(upload)) ? current : [...current, ...added.filter(upload => !current.includes(upload))]));
    this.write();
  }

  protected remove(upload: FileUpload): void {
    this.uploads.update(current => current.filter(one => one !== upload));
    this.write();
  }

  protected clear(): void {
    this.uploads.set([]);
    this.unreadable.set([]);
    this.write();
  }

  protected size(upload: FileUpload): string {
    return formatFileSize(upload.file.size);
  }

  /** A text with its `{0}`, `{1}`… filled in. */
  protected fill(key: string, ...values: (string | number)[]): string {
    return this.lang.t(key).replace(/\{(\d+)\}/g, (match, index: string) => (Number(index) < values.length ? String(values[Number(index)]) : match));
  }

  private write(): void {
    const value = localValueOf(this.uploads());
    if (sameLocalFiles(value, this.lastWritten) && (value === null) === (this.lastWritten === null)) return;
    this.lastWritten = value;
    this.valueChange()?.(value);
  }
}
