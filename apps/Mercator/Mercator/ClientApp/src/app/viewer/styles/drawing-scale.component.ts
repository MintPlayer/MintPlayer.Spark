import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { scaleChoices } from './size-mode';

/**
 * The drawing's scale, 1:n (styles PRD D29): a button that shows it and a menu of the usual scales. It sits in the status
 * bar and in the properties panel with nothing selected, which is the drawing's own properties.
 */
@Component({
  selector: 'app-drawing-scale',
  imports: [BsButtonTypeDirective, BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent, TranslateKeyPipe],
  template: `
    <button type="button" [color]="colors.secondary" [title]="'app.drawingScale' | t" [disabled]="!editable()" data-drawing-scale>
      1:{{ scale() }}
      <bs-dropdown-menu *bsDropdown (itemSelect)="scaleChange.emit(+$event.value)">
        @for (choice of choices(); track choice) {
          <bs-dropdown-item [value]="'' + choice" [attr.data-scale-choice]="choice">1:{{ choice }}</bs-dropdown-item>
        }
      </bs-dropdown-menu>
    </button>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrawingScaleComponent {
  readonly scale = input.required<number>();
  /** Whether this tab may change it (the edit lease). */
  readonly editable = input(true);
  readonly scaleChange = output<number>();

  protected readonly colors = Color;
  protected readonly choices = computed(() => scaleChoices(this.scale()));
}
