import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SparkAttributeColumnRenderer, SparkAttributeDetailRenderer } from './spark-attribute-renderer';

/**
 * Whether `value` is a path on this site: it starts with one `/`, and holds no backslash or control character. Anything
 * else (another origin, `//host`, `javascript:`) is not a link this renderer makes.
 */
export function isSameOriginPath(value: unknown): value is string {
  return typeof value === 'string' && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(value);
}

/**
 * The core `download-link` renderer (docs/mercator_PRD.md §5.28): a string attribute that holds a path on this site,
 * such as an endpoint that streams a file, shows as a download link, on the detail page and in a grid. The server
 * decides who may download; the link only points there.
 *
 * - The link text is "Download" in the user's language, or the translation key in `rendererOptions.label`.
 * - A value that is not a same-origin path ({@link isSameOriginPath}) is shown as plain text, never as a link.
 */
@Component({
  selector: 'spark-download-link-renderer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (href(); as path) {
      <a [href]="path" download data-spark-download-link>{{ label() }}</a>
    } @else if (text()) {
      {{ text() }}
    }
  `,
})
export class SparkDownloadLinkRendererComponent implements SparkAttributeDetailRenderer, SparkAttributeColumnRenderer {
  readonly value = input<any>();
  readonly options = input<Record<string, any> | undefined>();

  protected readonly href = computed(() => (isSameOriginPath(this.value()) ? (this.value() as string) : null));
  protected readonly text = computed(() => {
    const value = this.value();
    return value === null || value === undefined ? '' : String(value);
  });
  // The language service, not the `t` pipe: ng-spark/pipes imports this entry point, so the pipe here would be a cycle.
  private readonly lang = inject(SparkLanguageService);
  protected readonly label = computed(() => {
    const label = this.options()?.['label'];
    return this.lang.t(typeof label === 'string' && label.length > 0 ? label : 'files.download');
  });
}
