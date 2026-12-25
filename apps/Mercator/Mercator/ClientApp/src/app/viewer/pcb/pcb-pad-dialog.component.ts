import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PcbPadKind, PcbPadLayerShape, PcbPadShape } from '@mintplayer/mercator-cad';
import { FOOTPRINT_GRID, FOOTPRINT_GRIDS, PCB_PAD_KINDS, PCB_PAD_SHAPES, type PcbPadChoice } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** A decimal as typed (a comma too), or null while it is none. */
const decimal = (text: string): number | null => (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/u.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null);

/**
 * The Pad tool's form (docs/mercator_pcb_PRD.md §5.4 L6, D18): every kind (plated hole, hole, SMD, edge connector, aperture), shape,
 * size, hole and slot, the mask and paste expansion (the footprint's, or the pad's own), castellated and pin in paste, and an outer
 * layer's own shape (the stack). The tool then places pads on the grid, the number counting on. What was filled in last is there again.
 */
@Component({
  selector: 'app-pcb-pad-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-pad-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbPadDialogComponent {
  readonly open = input.required<boolean>();
  readonly submitted = output<PcbPadChoice>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly kinds = PCB_PAD_KINDS.map((name, value) => ({ value, name }));
  protected readonly shapes = PCB_PAD_SHAPES.map((name, value) => ({ value, name }));
  protected readonly grids = [0, ...FOOTPRINT_GRIDS];
  protected readonly number = signal('1');
  protected readonly kind = signal<number>(PcbPadKind.Smd);
  protected readonly shape = signal<number>(PcbPadShape.Rect);
  protected readonly sizeX = signal('1');
  protected readonly sizeY = signal('1');
  protected readonly cornerRatio = signal('0.25');
  protected readonly drill = signal('0.8');
  protected readonly slotLength = signal('0');
  protected readonly bottom = signal(false);
  protected readonly inheritMask = signal(true);
  protected readonly maskExpansion = signal('0');
  protected readonly inheritPaste = signal(true);
  protected readonly pasteExpansion = signal('0');
  /** On at first (docs/mercator_pcb_capabilities_PRD.md C-D13): it is what the footprint wants, and the board's maker has the last word. */
  protected readonly plated = signal(true);
  protected readonly castellated = signal(false);
  protected readonly pinInPaste = signal(false);
  /** The stack (D2): a different shape and size on the bottom copper layer; off, one shape on every layer. */
  protected readonly ownBottom = signal(false);
  protected readonly bottomShape = signal<number>(PcbPadShape.Round);
  protected readonly bottomSizeX = signal('1');
  protected readonly bottomSizeY = signal('1');
  protected readonly grid = signal<number>(FOOTPRINT_GRID);

  /** What the kind has: a hole, and copper. */
  protected readonly hasHole = computed(() => this.kind() === PcbPadKind.ThroughHole || this.kind() === PcbPadKind.Hole);
  protected readonly hasCopper = computed(() => this.kind() !== PcbPadKind.Hole);
  protected readonly hasLead = computed(() => this.kind() === PcbPadKind.ThroughHole);
  protected readonly isRoundRect = computed(() => this.shape() === PcbPadShape.RoundRect);
  /** A pad on one outer layer: only an SMD or an edge pad can be on the bottom. */
  protected readonly onOneSide = computed(() => this.kind() === PcbPadKind.Smd || this.kind() === PcbPadKind.EdgeConnector);

  /** The answer the fields make; null while a size, a hole or an expansion is no number. */
  protected readonly choice = computed<PcbPadChoice | null>(() => {
    const sizeX = decimal(this.sizeX());
    const sizeY = decimal(this.sizeY());
    const ratio = decimal(this.cornerRatio());
    const drill = decimal(this.drill());
    const slot = decimal(this.slotLength());
    const mask = decimal(this.maskExpansion());
    const paste = decimal(this.pasteExpansion());
    const bottomX = decimal(this.bottomSizeX());
    const bottomY = decimal(this.bottomSizeY());
    if (sizeX === null || sizeY === null || ratio === null || drill === null || slot === null || mask === null || paste === null || bottomX === null || bottomY === null) return null;
    const hole = this.hasHole();
    if (sizeX <= 0 || sizeY <= 0 || ratio < 0 || ratio > 0.5 || (hole && drill <= 0) || slot < 0 || (this.ownBottom() && (bottomX <= 0 || bottomY <= 0))) return null;
    const stack = this.ownBottom() && this.hasLead() ? [Object.assign(new PcbPadLayerShape(), { copper: 1, shape: this.bottomShape(), sizeX: bottomX, sizeY: bottomY })] : [];
    return {
      grid: this.grid(),
      members: {
        number: this.number().trim(),
        kind: this.kind(),
        shape: this.shape(),
        sizeX,
        sizeY,
        cornerRatio: ratio,
        drill: hole ? drill : 0,
        slotLength: hole ? slot : 0,
        bottom: this.onOneSide() && this.bottom(),
        inheritMask: this.inheritMask(),
        maskExpansion: this.inheritMask() ? 0 : mask,
        inheritPaste: this.inheritPaste(),
        pasteExpansion: this.inheritPaste() ? 0 : paste,
        plated: this.hasLead() && this.plated(),
        castellated: this.hasLead() && this.castellated(),
        pinInPaste: this.hasLead() && this.pinInPaste(),
        layerShapes: stack,
      },
    };
  });

  protected apply(): void {
    const choice = this.choice();
    if (choice !== null) this.submitted.emit(choice);
  }
}
