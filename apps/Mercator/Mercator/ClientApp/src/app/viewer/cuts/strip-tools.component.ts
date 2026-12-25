import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { stripOf } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { SceneSection } from '../images/image-setup';
import { STRIP_DRAWER } from './strip-drawer';

/** The drawing of a strip of a point cloud (docs/mercator_3d_views_PRD.md D44): it is made, opened, and made again when the strip was moved. */
@Component({
  selector: 'app-strip-tools',
  imports: [BsButtonTypeDirective, RouterLink, SparkIconComponent, TranslateKeyPipe],
  template: `
    @if (drawer !== null) {
      @if (busy(); as now) {
        <span class="hint" role="status" data-strip-busy>{{ 'app.stripCollecting' | t }} {{ percent(now.part) }} %</span>
        <button type="button" [color]="colors.secondary" (click)="drawer.stop()" data-strip-stop>{{ 'common.cancel' | t }}</button>
      } @else {
        <button type="button" [color]="made() === null ? colors.primary : colors.secondary" [disabled]="drawer.busy() !== null" [title]="(made() === null ? 'app.stripDrawTitle' : 'app.stripAgainTitle') | t" (click)="make()" data-strip-draw>
          <spark-icon name="pencil" />
          {{ (made() === null ? 'app.stripDraw' : 'app.stripAgain') | t }}
        </button>
        @if (made(); as drawing) {
          <a [routerLink]="drawing.link" queryParamsHandling="merge" [queryParams]="{ view: null }" data-strip-open>{{ 'app.stripOpen' | t }}</a>
          @if (drawing.outdated) {
            <span class="hint" data-strip-outdated>{{ 'app.stripOutdated' | t }}</span>
          }
        }
      }
      @if (drawer.error(); as problem) {
        <span class="problem" role="alert" data-strip-problem>{{ problem }}</span>
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StripToolsComponent {
  readonly strip = input.required<ReturnType<typeof stripOf>>();
  /** The section that the strip was kept as; null when it wasn't yet. */
  readonly section = input<SceneSection | null>(null);
  /** Keeps it as a section, whose drawing it then is; null when it can't be kept. */
  readonly keep = input.required<() => SceneSection | null>();

  protected readonly colors = Color;
  protected readonly drawer = inject(STRIP_DRAWER, { optional: true });
  protected readonly made = computed(() => {
    const section = this.section();
    return section === null ? null : (this.drawer?.drawingOf(section) ?? null);
  });
  protected readonly busy = computed(() => {
    const now = this.drawer?.busy() ?? null;
    return now !== null && now.section === this.section()?.id ? now : null;
  });
  protected readonly percent = (part: number): number => Math.round(100 * part);

  protected make(): void {
    const section = this.section() ?? this.keep()();
    if (section !== null) void this.drawer?.make(section, this.strip());
  }
}
