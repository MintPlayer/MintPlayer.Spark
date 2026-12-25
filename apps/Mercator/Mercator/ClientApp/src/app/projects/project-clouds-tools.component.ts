import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CloudColors } from '@mintplayer/mercator-cloud';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';
import { PointCloudsService, type CloudUpload } from '../clouds/point-clouds.service';
import type { ListedCloud, ProjectClouds } from './project-clouds';

const COLORS: readonly { readonly colors: CloudColors; readonly label: string }[] = [
  { colors: 'own', label: 'app.cloudColorsOwn' },
  { colors: 'brightness', label: 'app.cloudColorsBrightness' },
  { colors: 'kind', label: 'app.cloudColorsKind' },
  { colors: 'part', label: 'app.cloudColorsPart' },
];

/** The point clouds under the project's 3D picture (docs/mercator_point_clouds_PRD.md D2, D8, D10): each on and off, and its parts, and what their colours say. */
@Component({
  selector: 'app-project-clouds-tools',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './project-clouds-tools.component.html',
  styleUrl: './project-clouds-tools.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectCloudsToolsComponent {
  private readonly language = inject(SparkLanguageService);

  readonly clouds = input.required<ProjectClouds>();
  /** Everything has the colour of its height, so the clouds have no colours of their own. */
  readonly byHeight = input(false);
  /** The user has the files of this one, whose points aren't here. */
  readonly wanted = output<ListedCloud>();

  protected readonly buttons = Color;
  protected readonly choices = COLORS;
  /** The key of the cloud whose parts are listed. */
  protected readonly unfolded = signal<string | null>(null);
  protected readonly unfoldedCloud = computed(() => this.clouds().list().find(({ key, shown, parts }) => key === this.unfolded() && shown && parts.length > 0) ?? null);
  /** Those that are shown as a box alone. */
  protected readonly away = computed(() => this.clouds().list().filter(({ shown, state }) => shown && state === 'away'));
  protected readonly failed = computed(() => this.clouds().list().filter(({ shown, state }) => shown && state === 'failed'));

  private readonly pointClouds = inject(PointCloudsService);
  /** The clouds whose tiles are being sent to the server from this tab, or failed to be (field notes PRD D55). */
  protected readonly sending = computed(() =>
    this.clouds()
      .list()
      .flatMap((cloud) => {
        const upload = this.pointClouds.uploads().get(cloud.key);
        return upload === undefined ? [] : [{ cloud, upload }];
      }),
  );

  protected sendingText(name: string, { done, total }: CloudUpload): string {
    return fillText(this.language.t('app.cloudUploading'), name, total === 0 ? 0 : Math.floor((100 * done) / total));
  }

  protected failedText(name: string, { error }: CloudUpload): string {
    return fillText(this.language.t('app.cloudUploadFailed'), name, error ?? '');
  }

  protected send(cloud: ListedCloud): void {
    void this.pointClouds.upload(cloud.key, cloud.fingerprint);
  }

  protected dismiss(key: string): void {
    this.pointClouds.dismissUpload(key);
  }

  protected points(count: number): string {
    return new Intl.NumberFormat(this.language.language(), { notation: 'compact', maximumFractionDigits: 1 }).format(count);
  }

  protected unfold(key: string): void {
    this.unfolded.update((now) => (now === key ? null : key));
  }
}
