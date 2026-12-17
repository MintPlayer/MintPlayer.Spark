import { ChangeDetectionStrategy, Component, computed, inject, Injector, input, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import type { SparkQueryListContext } from '@mintplayer/ng-spark/panels';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { fillText } from '../fill-text';

/** The files "Import a design…" takes (§5.11 I6): EAGLE's schematic and board, and EasyEDA Standard's source (I4). */
export const DESIGN_IMPORT_ACCEPT = '.sch,.brd,.json';

/**
 * "Import a design…" on the PCB designs list (docs/mercator_pcb_PRD.md §5.11 I6), registered as a query-page action and drawn only on
 * that list, for a user who may make a design. An EAGLE schematic and board (one or both) or an EasyEDA file become a new design; what
 * the import left out is listed before the design opens, and a design with nothing left out opens at once. The action is drawn on the
 * app's first page, so the import and the CAD libraries it reads with load on its first use, not with the app.
 */
@Component({
  selector: 'app-import-pcb-design-action',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  template: `
    @if (visible()) {
      <input #designInput type="file" multiple hidden [accept]="accept" (change)="importFiles($event)" data-pcb-design-import-input />
      <button type="button" [color]="colors.secondary" [disabled]="working()" [title]="'app.pcbDesignImportTitle' | t" (click)="designInput.click()" data-pcb-design-import>
        {{ (working() ? 'app.pcbDesignImporting' : 'app.pcbDesignImport') | t }}
      </button>
      <bs-modal [open]="report() !== null" (openChange)="$event || report.set(null)">
        <ng-container *bsModalHeader>{{ 'app.pcbDesignImportHeading' | t }}</ng-container>
        @if (report(); as r) {
          <div data-pcb-design-import-report>
            @if (r.failed !== null) {
              <bs-alert color="danger" data-pcb-design-import-failed>{{ r.failed }}</bs-alert>
            } @else {
              <p data-pcb-design-import-made>{{ r.made }}</p>
              <h6>{{ 'app.pcbDesignImportSkipped' | t }}</h6>
              <ul data-pcb-design-import-skipped>
                @for (line of r.skipped; track $index) {
                  <li>{{ line }}</li>
                }
              </ul>
            }
          </div>
        }
        <ng-container *bsModalFooter>
          <button type="button" [color]="colors.secondary" (click)="report.set(null)" data-pcb-design-import-close>{{ 'app.pcbDesignImportClose' | t }}</button>
          @if (report()?.key; as key) {
            <button type="button" [color]="colors.primary" (click)="open(key)" data-pcb-design-import-open>{{ 'app.pcbDesignImportOpen' | t }}</button>
          }
        </ng-container>
      </bs-modal>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportPcbDesignActionComponent {
  readonly context = input.required<SparkQueryListContext>();

  private readonly injector = inject(Injector);
  private readonly lang = inject(SparkLanguageService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly colors = Color;
  protected readonly accept = DESIGN_IMPORT_ACCEPT;
  protected readonly working = signal(false);
  /** What the last import did: the design made and what it left out, or why it failed. */
  protected readonly report = signal<{ key: string | null; made: string; skipped: readonly string[]; failed: string | null } | null>(null);
  protected readonly visible = computed(() => this.context().query.name === 'My_PcbDesigns' && this.context().permissions?.canCreate === true);

  protected async importFiles(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const files = [...(field.files ?? [])];
    field.value = '';
    if (files.length === 0 || this.working()) return;
    this.working.set(true);
    try {
      const { PcbDesignImportService } = await import('./pcb-design-import.service');
      const made = await this.injector.get(PcbDesignImportService).importDesign(files);
      if (made.skipped.length === 0) {
        this.open(made.key);
        return;
      }
      this.report.set({ key: made.key, made: fillText(this.lang.t('app.pcbDesignImported'), made.name), skipped: made.skipped, failed: null });
    } catch (error) {
      const { failureText } = await import('./pcb-parts');
      this.report.set({ key: null, made: '', skipped: [], failed: fillText(this.lang.t('app.pcbDesignImportFailed'), failureText(error, this.lang)) });
    } finally {
      this.working.set(false);
    }
  }

  protected open(key: string): void {
    this.report.set(null);
    void this.router.navigate(['/d', `drawings/${key}`], { queryParams: sparkLanguageParams(this.route.snapshot.queryParams) });
  }
}
