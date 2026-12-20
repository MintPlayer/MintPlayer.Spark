import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { box, mat4Identity, type SceneNode } from '@mintplayer/mercator-view3d';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import type { AssemblyModel } from '../assembly/assembly-model';
import type { AssembledBoard, AssembledCase, AssembledUnit, Assembly } from '../assembly/assembly.protocol';
import { DrawingFilesService } from '../files/drawing-files.service';
import { PcbBoard3dPanelComponent, type Board3DSource } from './pcb-board3d-panel.component';

// The enclosure in the board's 3D window (docs/mercator_multi_board_PRD.md D23): one switch, for the board alone and with everything round it. jsdom has no WebGL,
// so what is looked at is the scene and not the picture.

const FACTS = {
  board: { items: [{ kind: 'slab', layer: 'board', pieces: [[[0, 0, 50, 0, 50, 40, 0, 40]]], z0: 0, z1: 1.6, color: [0, 0.5, 0, 1] }], min: [0, 0, 0], max: [50, 40, 1.6], thickness: 1.6 },
  models: [],
  maskColor: 'green',
  silkColor: 'white',
} as unknown as Board3DFacts;
const own = { design: 'drawings/amp', designKey: 'amp', designName: 'Amp', board: 1, name: 'Main', among: [{ id: 1 }], look: 'amp/1', copy: null, matrix: [...mat4Identity()], level: 0, lit: [], plate: null, empty: false } as unknown as AssembledBoard;
const enclosureOf = (over: Partial<AssembledCase> = {}): AssembledCase => ({ case: box([-5, -5, -5], [55, 45, 20]), lid: box([-5, -5, 20], [55, 45, 22]), problems: [], ...over }) as unknown as AssembledCase;
const assemblyOf = (over: Partial<AssembledUnit>): Assembly => ({ units: [{ key: 'box', name: 'Box', box: [-5, -5, 55, 45], enclosure: enclosureOf(), boards: [own], ...over }], cables: [], looks: new Map() });

describe('PcbBoard3dPanelComponent', () => {
  let fixture: ComponentFixture<PcbBoard3dPanelComponent>;
  let runs: WritableSignal<readonly number[]>;
  let enclosures: WritableSignal<readonly { key: string; id: string; name: string }[]>;
  let assembly: WritableSignal<Assembly | undefined>;
  let model: { show: ReturnType<typeof vi.fn> };

  const settle = async (wait = 0): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, i === 0 ? wait : 0));
    }
    fixture.detectChanges();
  };
  const find = <T extends HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-${mark}]`);
  const box3d = (mark: string): HTMLInputElement => find(mark)!.querySelector('input')!;
  const press = async (mark: string): Promise<void> => {
    box3d(mark).click();
    // Longer than the window waits for more edits.
    await settle(350);
  };
  const enclosed = (): string | null => find('pcb-board3d')!.getAttribute('data-pcb-board3d-enclosed');
  const state = (): string | null => find('pcb-board3d-enclosure-state')?.getAttribute('data-pcb-board3d-enclosure-state') ?? null;
  const round = (): SceneNode => (fixture.componentInstance as unknown as { framing: readonly SceneNode[] }).framing[0];

  beforeEach(async () => {
    runs = signal([]);
    enclosures = signal([{ key: 'box', id: 'drawings/box', name: 'Box' }]);
    assembly = signal<Assembly | undefined>(undefined);
    model = { show: vi.fn(async () => undefined) };
    const viewer: Board3DSource = {
      board3d: async () => FACTS,
      setBoardColors: () => undefined,
      name: () => 'Amp.mcad',
      enclosureRuns: () => runs(),
      litNets: () => [],
      litCopper: async () => [],
      rest: {
        live: {} as Board3DSource['rest']['live'],
        drawingKey: () => 'amp',
        wholeDrawing: async () => ({}) as never,
        wish: () => (enclosures().length === 0 ? null : { enclosures: enclosures(), designs: [], others: ['amp'], implementations: { amp: 1 } }),
        board: () => 1,
      },
    };
    vi.stubGlobal('ResizeObserver', class {
      observe(): void {}
      disconnect(): void {}
      unobserve(): void {}
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
        { provide: DrawingFilesService, useValue: {} },
      ],
    });
    fixture = TestBed.createComponent(PcbBoard3dPanelComponent);
    fixture.componentRef.setInput('viewer', viewer);
    const stub = { ...model, assembly, failed: signal(null), busy: signal(false), modelsRead: signal(0), missing: () => [], lookOf: () => FACTS, modelsOf: () => new Map(), stop: () => undefined };
    (fixture.componentInstance as unknown as { rest: WritableSignal<AssemblyModel> }).rest.set(stub as unknown as AssemblyModel);
    await settle(350);
  });
  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('puts the case round the board and takes it away, beside the switches of the layers', async () => {
    expect([find('pcb-board3d')!.hasAttribute('data-pcb-board3d-drawn'), box3d('pcb-board3d-enclosure').checked, enclosed()]).toEqual([true, false, null]);
    expect(model.show).not.toHaveBeenCalled();
    await press('pcb-board3d-enclosure');
    expect(model.show).toHaveBeenCalledWith(expect.objectContaining({ implementations: { amp: 1 } }));
    expect([state(), enclosed()]).toEqual(['busy', null]);
    assembly.set(assemblyOf({}));
    await settle();
    expect([state(), enclosed(), round().children[0].children.length]).toEqual([null, 'case', 2]);
    // It is framed with the board, and the layers can still be switched.
    expect(round().worldBounds()!.max[0]).toBeCloseTo(55);
    expect(find("pcb-board3d-layer='copper'")).not.toBeNull();
    await press('pcb-board3d-enclosure');
    expect([enclosed(), round().worldBounds()]).toEqual([null, null]);
  });

  it('shows the lines of an enclosure without a case, and says when the board stands in none', async () => {
    runs.set([0, 0, 60, 0]);
    await press('pcb-board3d-enclosure');
    assembly.set(assemblyOf({ enclosure: enclosureOf({ case: null, lid: null }) }));
    await settle();
    expect([enclosed(), state(), round().lines?.length]).toEqual(['lines', null, 6]);
    runs.set([]);
    assembly.set(assemblyOf({ boards: [] }));
    await settle();
    expect([enclosed(), state()]).toEqual([null, 'none']);
    // No enclosure left: no switch, and nothing to say of it.
    enclosures.set([]);
    await settle();
    expect([find('pcb-board3d-enclosure'), state()]).toEqual([null, null]);
  });

  it('has the same switch with everything round the board', async () => {
    assembly.set(assemblyOf({}));
    await press('pcb-board3d-rest');
    expect([find('pcb-board3d-layer'), box3d('assembly3d-enclosure').checked, find('assembly3d-case') !== null]).toEqual([null, true, true]);
    await press('assembly3d-enclosure');
    expect([box3d('assembly3d-enclosure').checked, find('assembly3d-case'), find('assembly3d-lid')]).toEqual([false, null, null]);
    await press('pcb-board3d-rest');
    expect([box3d('pcb-board3d-enclosure').checked, enclosed()]).toEqual([false, null]);
  });
});
