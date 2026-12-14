import { ChangeDetectionStrategy, Component, computed, effect, inject, Injector, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { SparkAttributeEditRenderer } from '@mintplayer/ng-spark/renderers';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';

/** An item to choose: its key, and how it reads in the list. */
interface Choice {
  readonly key: string;
  readonly label: string;
}

/**
 * A code's symbol or line style in its dialog (docs/mercator_surveying_PRD.md D13): the items of the user's style drawings
 * and the starter's, and for a line style the program's own linetypes before them. The renderer option `kind` says which.
 * The style library brings the CAD libraries with it, so it is loaded here and not with the app.
 */
@Component({
  selector: 'app-style-item-edit',
  imports: [BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './style-item-edit.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StyleItemEditComponent implements SparkAttributeEditRenderer {
  readonly value = input<unknown>();
  readonly options = input<Record<string, any>>();
  readonly valueChange = input<(value: unknown) => void>(() => {});

  private readonly injector = inject(Injector);
  private readonly lang = inject(SparkLanguageService);

  protected readonly chosen = signal('');
  /** Null until the style drawings are read. */
  private readonly found = signal<readonly Choice[] | null>(null);

  /** The list: what was found, and the code's own item when that isn't among it. */
  protected readonly choices = computed<readonly Choice[]>(() => {
    const found = this.found();
    const key = this.chosen();
    if (key === '' || found?.some((choice) => choice.key === key) === true) return found ?? [];
    const label = shown(key);
    return [{ key, label: found === null ? label : `${label} (${this.lang.t('app.codeStyleMissing')})` }, ...(found ?? [])];
  });

  constructor() {
    effect(() => {
      const value = this.value();
      this.chosen.set(typeof value === 'string' ? value : '');
    });
    effect(() => {
      const kind = this.options()?.['kind'];
      if (kind === 'symbol' || kind === 'lineStyle') void this.load(kind);
    });
  }

  protected choose(key: string): void {
    this.chosen.set(key);
    this.valueChange()(key === '' ? null : key);
  }

  private async load(kind: 'symbol' | 'lineStyle'): Promise<void> {
    const [{ StyleLibraryService }, { namedOptions, linetypeChoices }] = await Promise.all([
      import('../viewer/styles/style-library.service'),
      import('../viewer/styles/linetype-choices'),
    ]);
    const library = this.injector.get(StyleLibraryService);
    await library.refresh();
    const named = namedOptions(kind === 'symbol' ? library.symbols() : library.lineStyles());
    if (kind === 'symbol') {
      this.found.set(named.map(({ value, label }) => ({ key: value, label })));
      return;
    }
    const { names, labels } = linetypeChoices([], named, (key) => this.lang.t(key));
    this.found.set(names.map((key) => ({ key, label: labels.get(key) ?? key })));
  }
}

const shown = (key: string): string => key.replace('$', ' › ');
