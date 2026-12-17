import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PcbStackKind } from '@mintplayer/mercator-cad';
import { Stackup } from '@mintplayer/mercator-pcb';
import type { StackupAnswer, StackupLayerSettings } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { PcbAdvancedAnswer, PcbStackupFacts } from '../annotate/annotation.protocol';
import { typedLength } from './pcb-zone-dialog.component';

/** A layer's kind as the form names it, by `PcbStackKind`. */
export const STACK_KINDS = [
  { value: PcbStackKind.Copper, key: 'app.pcbStackupCopper', kernel: 'copper' },
  { value: PcbStackKind.Prepreg, key: 'app.pcbStackupPrepreg', kernel: 'prepreg' },
  { value: PcbStackKind.Core, key: 'app.pcbStackupCore', kernel: 'core' },
  { value: PcbStackKind.SolderMask, key: 'app.pcbStackupMask', kernel: 'soldermask' },
] as const;

/** A layer as the form edits it: its numbers as typed. */
interface Row {
  readonly kind: number;
  readonly name: string;
  readonly material: string;
  readonly thickness: string;
  readonly permittivity: string;
  readonly lossTangent: string;
}

const rowOf = (layer: StackupLayerSettings): Row => ({
  kind: layer.kind,
  name: layer.name,
  material: layer.material,
  thickness: String(layer.thickness),
  permittivity: String(layer.permittivity),
  lossTangent: String(layer.lossTangent),
});

/** The rows as the design stores them; null when a number does not read. */
export function layersOf(rows: readonly Row[]): StackupLayerSettings[] | null {
  const layers = rows.map((row) => ({
    kind: row.kind,
    name: row.name.trim(),
    material: row.material.trim(),
    thickness: typedLength(row.thickness),
    permittivity: row.kind === PcbStackKind.Copper ? 0 : typedLength(row.permittivity),
    lossTangent: row.kind === PcbStackKind.Copper ? 0 : typedLength(row.lossTangent),
  }));
  return layers.every((layer) => layer.thickness > 0 && layer.permittivity >= 0 && layer.lossTangent >= 0) ? layers : null;
}

/** The kernel's stack-up of the layers (§5.9 A4): what the impedance is worked out on. */
export function kernelStackup(layers: readonly StackupLayerSettings[]): Stackup {
  const stackup = new Stackup();
  for (const layer of layers) {
    const kind = STACK_KINDS.find((candidate) => candidate.value === layer.kind)?.kernel;
    if (kind !== undefined) stackup.addLayer(kind, layer.name, layer.material, layer.thickness, layer.permittivity, layer.lossTangent);
  }
  return stackup;
}

/**
 * STACKUP's form (docs/mercator_pcb_PRD.md §5.9 A4, D9, D15): each layer from the top with its material, thickness, relative
 * permittivity and loss tangent, the total height; and on a copper layer the impedance of a width, the width for an impedance and a
 * pair's impedance at a gap (IPC-2141A's closed forms). Preset puts the generic FR-4 stack-up back; the fab's own is the user's to type.
 */
@Component({
  selector: 'app-pcb-stackup-dialog',
  imports: [
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    BsTableComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './pcb-stackup-dialog.component.html',
  styleUrl: './pcb-stackup-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbStackupDialogComponent {
  readonly open = input.required<boolean>();
  readonly facts = input<PcbAdvancedAnswer>(null);
  readonly submitted = output<StackupAnswer>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly kinds = STACK_KINDS;
  protected readonly copperKind = PcbStackKind.Copper;
  protected readonly stack = computed(() => {
    const facts = this.facts();
    return facts !== null && !Array.isArray(facts) && 'preset' in facts ? (facts as PcbStackupFacts) : null;
  });
  protected readonly rows = signal<Row[]>([]);
  /** The impedance calculator: the copper layer, a width, a target and a pair's gap, as typed. */
  protected readonly copper = signal(0);
  protected readonly width = signal('0.2');
  protected readonly target = signal('50');
  protected readonly gap = signal('0.15');

  private readonly reset = effect(() => {
    const stack = this.stack();
    if (stack === null) return;
    untracked(() => {
      this.rows.set(stack.layers.map(rowOf));
      this.copper.set(0);
      const classed = stack.classes.find((netClass) => netClass.impedance > 0);
      if (classed !== undefined) {
        this.width.set(String(classed.width));
        this.target.set(String(classed.impedance));
      }
    });
  });

  protected readonly layers = computed(() => layersOf(this.rows()));
  protected readonly total = computed(() => this.layers()?.reduce((sum, layer) => sum + layer.thickness, 0) ?? null);
  protected readonly copperLayers = computed(() => this.rows().filter((row) => row.kind === PcbStackKind.Copper).map((row, at) => ({ at, name: row.name || String(at + 1) })));
  /** The calculator's answers in Ω and mm; null where a number does not read or the stack has no such layer. */
  protected readonly impedance = computed(() => {
    const layers = this.layers();
    const [width, target, gap] = [typedLength(this.width()), typedLength(this.target()), typedLength(this.gap())];
    if (layers === null || !(width > 0)) return null;
    const stackup = kernelStackup(layers);
    const k = this.copper();
    if (k >= stackup.copperCount()) return null;
    const single = stackup.singleImpedance(k, width);
    const forTarget = target > 0 ? stackup.widthForImpedance(k, target) : -1;
    const differential = gap > 0 ? stackup.differentialImpedance(k, width, gap) : -1;
    return { single, forTarget: forTarget > 0 ? forTarget : null, differential: differential > 0 ? differential : null };
  });

  protected update(at: number, change: Partial<Row>): void {
    this.rows.update((rows) => rows.map((row, i) => (i === at ? { ...row, ...change } : row)));
  }

  /** A layer below `at`: a prepreg after copper, else copper; a stack-up's copper count must stay the board's. */
  protected add(at: number): void {
    this.rows.update((rows) => [...rows.slice(0, at + 1), { kind: PcbStackKind.Prepreg, name: '', material: 'FR-4', thickness: '0.2', permittivity: '4.4', lossTangent: '0.02' }, ...rows.slice(at + 1)]);
  }

  protected remove(at: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== at));
  }

  protected preset(): void {
    const stack = this.stack();
    if (stack !== null) this.rows.set(stack.preset.map(rowOf));
  }

  /** Whether the copper count is the board's: a stack-up of another count would not be the board's. */
  protected copperMatches(): boolean {
    const stack = this.stack();
    return stack !== null && this.copperLayers().length === stack.copperCount;
  }

  protected apply(): void {
    const layers = this.layers();
    if (layers === null || !this.copperMatches()) return;
    this.submitted.emit({ layers });
  }

  protected usePreset(): void {
    this.submitted.emit({ layers: null });
  }

  protected fixed(value: number): string {
    return value.toFixed(value < 1 ? 3 : 1);
  }
}
