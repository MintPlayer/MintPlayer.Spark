import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { fromRadians, toRadians } from '@mintplayer/mercator-core';
import { formatColor, formatLineWeight, formatTransparency, parseColor, parseLineWeight, parseTransparency, type PropertyChange, type PropertyRow } from '@mintplayer/mercator-snap';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** A number as the panel shows it: no float noise past the sixth decimal. */
const shownNumber = (value: number): string => String(Math.round(value * 1e6) / 1e6);

/** A typed number, a decimal comma accepted; null when it is none. */
const typedNumber = (text: string): number | null => (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null);

/**
 * The properties panel (PRD §5.38, M6): the selection's rows, one value each or *varies*, which the worker answers from
 * the real entities. An edit is parsed here (a colour, a lineweight, an angle in the readout's unit) and sent as a
 * change; the panel follows the selection and stays open beside the drawing, so it has no backdrop.
 */
@Component({
  selector: 'app-properties-panel',
  imports: [BsOffcanvasComponent, BsOffcanvasHeaderDirective, BsFormComponent, BsFormControlDirective, BsToggleButtonComponent, TranslateKeyPipe],
  templateUrl: './properties-panel.component.html',
  styleUrl: './properties-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PropertiesPanelComponent {
  readonly open = model(false);
  readonly rows = input.required<readonly PropertyRow[]>();
  /** How many entities the rows are of; 0 for the drawing's current properties. */
  readonly selected = input.required<number>();
  /** The drawing's layers and linetypes, offered as the layer and linetype rows are typed. */
  readonly layers = input<readonly string[]>([]);
  readonly linetypes = input<readonly string[]>([]);
  readonly angleUnit = input<string>('deg');
  readonly edited = output<PropertyChange>();

  protected readonly general = computed(() => this.rows().filter((row) => row.section === 'general'));
  protected readonly geometry = computed(() => this.rows().filter((row) => row.section === 'geometry'));

  protected label(row: PropertyRow): string {
    return `app.prop${row.key.charAt(0).toUpperCase()}${row.key.slice(1)}`;
  }

  /** The unit an angle is shown and typed in: gon, or else degrees. */
  private unit(): 'gon' | 'deg' {
    return this.angleUnit() === 'gon' ? 'gon' : 'deg';
  }

  /** A row's value as the input shows it; empty when the selection differs. */
  protected shown(row: PropertyRow): string {
    const value = row.value;
    if (value === null) return '';
    switch (row.kind) {
      case 'color':
        return formatColor(value as number);
      case 'lineweight':
        return formatLineWeight(value as number);
      case 'transparency':
        return formatTransparency(value as number);
      case 'angle':
        return shownNumber(fromRadians(value as number, this.unit()));
      case 'number':
        return shownNumber(value as number);
      default:
        return String(value);
    }
  }

  protected listOf(row: PropertyRow): string | null {
    return row.kind === 'layer' ? 'properties-layers' : row.kind === 'linetype' ? 'properties-linetypes' : null;
  }

  /** An input's new text, parsed by the row's kind: the change goes out, or the input goes back to the value it had. */
  protected commit(row: PropertyRow, event: Event): void {
    const input = event.target as HTMLInputElement;
    const text = input.value;
    const value = this.parse(row, text);
    if (value === null || (!row.varies && value === row.value)) {
      input.value = this.shown(row);
      return;
    }
    this.edited.emit({ key: row.key, value });
  }

  protected flag(row: PropertyRow, on: boolean): void {
    this.edited.emit({ key: row.key, value: on });
  }

  private parse(row: PropertyRow, text: string): string | number | null {
    switch (row.kind) {
      case 'color':
        return parseColor(text);
      case 'lineweight':
        return parseLineWeight(text);
      case 'transparency':
        return parseTransparency(text);
      case 'angle': {
        const n = typedNumber(text);
        return n === null ? null : toRadians(n, this.unit());
      }
      case 'number':
        return typedNumber(text);
      case 'layer':
      case 'linetype':
        return text.trim() === '' ? null : text.trim();
      default:
        return text;
    }
  }
}
