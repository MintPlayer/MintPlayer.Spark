import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import type { PropertyChange, PropertyRow } from '@mintplayer/mercator-snap';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { provideAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { ColorIndexRendererComponent } from './color-index-renderer.component';
import { mercatorShapeActions, type LayerRefusal, type ShapeContext } from './shape-object';
import { TrueColorRendererComponent } from './true-color-renderer.component';

/**
 * The properties panel (PRD §5.38, M6): the selection's rows, one value each or *varies*, which the worker answers from
 * the real entities. Spark's own form renders them (docs/spark_client_objects_PRD.md, #753): the rows are a
 * `MercatorShape`, a JSON-only virtual type whose labels, groups, lookups and rights come from the server, and a
 * committed field goes out as the row change it always was. The panel follows the selection and stays open beside the
 * drawing, so it has no backdrop.
 */
@Component({
  selector: 'app-properties-panel',
  imports: [BsOffcanvasComponent, BsOffcanvasHeaderDirective, SparkClientObjectFormComponent, TranslateKeyPipe],
  // The colour's renderers (D14), here and not in provideSpark: they and the colour picker stay in the editor's chunk.
  providers: [
    provideAttributeRenderers([
      {
        name: 'mercatorColorIndex',
        editComponent: ColorIndexRendererComponent,
      },
      {
        name: 'mercatorTrueColor',
        editComponent: TrueColorRendererComponent,
      },
    ]),
  ],
  templateUrl: './properties-panel.component.html',
  styleUrl: './properties-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PropertiesPanelComponent {
  readonly open = model(false);
  readonly rows = input.required<readonly PropertyRow[]>();
  /** How many entities the rows are of; 0 for the drawing's current properties. */
  readonly selected = input.required<number>();
  /** The drawing's layers and linetypes: the Layer and Linetype fields' candidates. */
  readonly layers = input<readonly string[]>([]);
  readonly linetypes = input<readonly string[]>([]);
  readonly angleUnit = input<string>('deg');
  /** Adds a layer to the drawing: the Layer field's Add new (D13). */
  readonly addLayer = input<(name: string) => Promise<LayerRefusal | null>>(() => Promise.resolve('readOnly'));
  readonly edited = output<PropertyChange>();

  protected readonly actions = mercatorShapeActions;

  /** What the shape is loaded from: new rows (the worker's answer to a selection or an edit) load it again. */
  protected readonly context = computed<ShapeContext>(() => ({
    rows: this.rows(),
    layers: this.layers(),
    linetypes: this.linetypes(),
    angleUnit: this.angleUnit() === 'gon' ? 'gon' : 'deg',
    edit: (change) => this.edited.emit(change),
    addLayer: this.addLayer(),
  }));
}
