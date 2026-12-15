import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../../fill-text';
import { AccountAssetsService } from '../../viewer/files/account-assets.service';
import type { AccountAsset, AccountAssetList } from '../../viewer/files/file-types';
import { sampleOf, type FontSample } from '../../viewer/files/font-sample';
import { megabytesText } from '../../viewer/files/image-prepare';
import { forgetUserFontBytes } from '../../viewer/files/user-fonts';

/** A font file up to this size is drawn as soon as the list is there; a larger one has a button (parsing 30 MB takes a while). */
const AUTO_SAMPLE_BYTES = 3 * 1024 * 1024;

/** One row of the list. */
interface Row {
  readonly asset: AccountAsset;
  readonly size: string;
  readonly kindKey: string;
  readonly isFont: boolean;
  readonly auto: boolean;
}

/**
 * The account's own fonts and pen tables, in Spark's account area (annotation PRD D2, D15, M2, M13): upload, the list with each file's
 * kind and size, a sample of a font's letters drawn with the font itself, and delete. A drawing finds a font here by its file name before a
 * stand-in is chosen. A pen table is read when a sheet is plotted. The page asks the user to have the right to the fonts they add, and says nothing more
 * about them.
 */
@Component({
  selector: 'app-fonts',
  imports: [BsAlertComponent, BsBadgeComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsTableComponent, RouterLink, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './fonts.component.html',
  styleUrl: './fonts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class FontsComponent {
  private readonly service = inject(AccountAssetsService);
  private readonly lang = inject(SparkLanguageService);

  protected readonly colors = Color;
  protected readonly accept = '.ttf,.otf,.ttc,.shx,.ctb,.stb';
  protected readonly list = signal<AccountAssetList | null>(null);
  protected readonly loading = signal<'loading' | 'loaded' | 'failed'>('loading');
  protected readonly working = signal(false);
  protected readonly errors = signal<readonly string[]>([]);
  protected readonly added = signal(0);
  protected readonly asking = signal<AccountAsset | null>(null);
  protected readonly samples = signal<Readonly<Record<string, FontSample | 'none' | 'loading'>>>({});

  protected readonly rows = computed<readonly Row[]>(() =>
    (this.list()?.assets ?? []).map((asset) => ({
      asset,
      size: megabytesText(asset.bytes),
      kindKey: `app.fontsKind_${asset.kind}`,
      isFont: asset.kind === 'font' || asset.kind === 'shx',
      auto: asset.bytes <= AUTO_SAMPLE_BYTES,
    })),
  );

  protected readonly storageText = computed(() => {
    const list = this.list();
    return list === null ? null : fillText(this.lang.t('app.fontsStorage'), megabytesText(list.storageBytes), megabytesText(list.maxStorageBytes));
  });

  protected readonly askText = computed(() => {
    const asset = this.asking();
    return asset === null ? null : fillText(this.lang.t('app.fontsDeleteAsk'), asset.name);
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set('loading');
    try {
      const list = await this.service.list();
      this.list.set(list);
      this.loading.set('loaded');
      for (const asset of list.assets) if (this.isFont(asset) && asset.bytes <= AUTO_SAMPLE_BYTES) void this.showSample(asset);
    } catch {
      this.loading.set('failed');
    }
  }

  private isFont(asset: AccountAsset): boolean {
    return asset.kind === 'font' || asset.kind === 'shx';
  }

  protected async upload(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const files = [...(field.files ?? [])];
    field.value = '';
    if (files.length === 0) return;
    this.working.set(true);
    this.errors.set([]);
    this.added.set(0);
    const errors: string[] = [];
    let added = 0;
    // One after the other: each answer says whether the next still fits, and the same name twice is refused.
    for (const file of files) {
      try {
        await this.service.upload(file, file.name);
        added++;
      } catch (error) {
        errors.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.errors.set(errors);
    this.added.set(added);
    this.working.set(false);
    await this.load();
  }

  protected async confirmDelete(): Promise<void> {
    const asset = this.asking();
    if (asset === null) return;
    this.working.set(true);
    this.errors.set([]);
    try {
      await this.service.delete(asset.id);
      forgetUserFontBytes();
      this.asking.set(null);
      await this.load();
    } catch (error) {
      this.errors.set([error instanceof Error ? error.message : String(error)]);
    } finally {
      this.working.set(false);
    }
  }

  /** Reads the font and draws its sample; a file that cannot be read says so instead of a sample. */
  protected async showSample(asset: AccountAsset): Promise<void> {
    this.samples.update((s) => ({ ...s, [asset.id]: 'loading' }));
    let result: FontSample | 'none' = 'none';
    try {
      result = sampleOf(asset.name, await this.service.bytes(asset.id)) ?? 'none';
    } catch {
      result = 'none';
    }
    this.samples.update((s) => ({ ...s, [asset.id]: result }));
  }

  /** The sample as the template reads it: the drawing, 'loading', or 'none'; undefined when not asked yet. */
  protected sampleOf(asset: AccountAsset): FontSample | 'none' | 'loading' | undefined {
    return this.samples()[asset.id];
  }

  protected isSample(value: FontSample | 'none' | 'loading' | undefined): value is FontSample {
    return typeof value === 'object';
  }

}
