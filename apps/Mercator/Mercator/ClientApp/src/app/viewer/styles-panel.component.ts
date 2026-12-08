import { ChangeDetectionStrategy, Component, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { StarterService } from './starter.service';
import type { StyleDrawingHost } from './style-drawing-host';
import type { StyleRow } from './style-protocol';

/**
 * The Styles panel of a style drawing (docs/mercator_styles_symbols_PRD.md D23, M3, M14, M15): every item with its kind and
 * state. An item that fails says why (the reason is a translation key) and is not offered anywhere. Clicking an item makes
 * its layer current and shows it. The panel also imports a `.lin` or `.pat` file and exports the line styles and the
 * patterns, and on the starter (read-only, D46) offers "Copy to my style drawings".
 */
@Component({
  selector: 'app-styles-panel',
  imports: [BsAlertComponent, BsButtonGroupComponent, BsButtonTypeDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './styles-panel.component.html',
  styleUrl: './styles-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StylesPanelComponent {
  readonly host = input.required<StyleDrawingHost>();
  /** The drawing's name: the export's file name. */
  readonly name = input('');
  /** The starter: read-only, copied rather than changed. */
  readonly starter = input(false);

  private readonly starters = inject(StarterService);
  private readonly router = inject(Router);
  private readonly file = viewChild<ElementRef<HTMLInputElement>>('file');

  protected readonly colors = Color;
  protected readonly kindLabels = { symbol: 'app.styleKindSymbol', lineStyle: 'app.styleKindLineStyle', pattern: 'app.styleKindPattern' } as const;
  protected readonly copying = signal(false);
  protected readonly error = signal<string | null>(null);

  protected choose(row: StyleRow): void {
    this.host().select(row);
  }

  protected add(): void {
    void this.host().askLayer('');
  }

  protected pick(): void {
    this.file()?.nativeElement.click();
  }

  /** The chosen file becomes items (M14, M17); the input is cleared so the same file can be chosen again. */
  protected async chosen(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file !== undefined) await this.host().importFile(file);
  }

  protected download(format: 'lin' | 'pat'): void {
    void this.host().exportFile(format, this.name());
  }

  /** "Copy to my style drawings" (D46): the copy is the user's own, and it opens. */
  protected async copy(): Promise<void> {
    this.copying.set(true);
    this.error.set(null);
    try {
      const key = await this.starters.copyToMine();
      await this.router.navigate(['/d', `Drawings/${key}`]);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.copying.set(false);
    }
  }
}
