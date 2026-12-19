import { computed, signal } from '@angular/core';
import type { BottomParts, FabFile, FabHouse } from '@mintplayer/mercator-pcb';
import type { Modification } from '@mintplayer/mercator-snap';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { PcbBoardFormat, PcbBomPart, PcbFabFacts } from '../annotate/annotation.protocol';
import { zipOf } from '../images/image-export-delivery';

// The board's outputs (docs/mercator_pcb_PRD.md §5.7 F4-F6): FAB makes the fab's files into one zip, BOM edits the parts' parameters a
// group at a time, BOARDEXPORT writes the board as a drawing. The worker reads the board and writes the files; nothing goes to a server.

/** The fabs FAB names its files for (F2), in the form's order. */
export const FAB_HOUSES: readonly FabHouse[] = ['jlcpcb', 'pcbway', 'eurocircuits', 'aisler', 'generic'];

/** A board whose files can be made, by the name the page gives it. */
export interface OutputBoard {
  readonly id: number;
  readonly name: string;
}

/** What FAB's form submits. */
export interface FabChoice {
  readonly fab: FabHouse;
  readonly job: boolean;
  readonly bom: boolean;
  readonly cpl: boolean;
  /** §5.11 I5: IPC-D-356A, the Gerber X3 component layers and IPC-2581, each written only when chosen. */
  readonly ipcD356: boolean;
  readonly gerberX3: boolean;
  readonly ipc2581: boolean;
  /** Degrees per footprint; a footprint with 0 has none. */
  readonly rotationOffsets: Readonly<Record<string, number>>;
  /** How the pick-and-place file turns a part on the bottom; '' until somebody said it, which is as seen from above. */
  readonly bottomParts: '' | BottomParts;
}

/** What DRC found before the files were made: said, not stopping them (F4). */
export interface FabChecks {
  readonly errors: number;
  readonly warnings: number;
}

/** A group of the BOM (F5): the parts with the same component, footprint and parameters. */
export interface BomGroup {
  readonly key: string;
  readonly component: string;
  readonly footprint: string;
  readonly parameters: Readonly<Record<string, string>>;
  readonly designators: readonly string[];
  readonly parts: readonly number[];
  /** None of its parts is on the board yet. */
  readonly unplaced: boolean;
}

/** What a BOM edit sets: a parameter, for every part of the groups chosen. */
export interface BomEdit {
  readonly parts: readonly number[];
  readonly name: string;
  readonly value: string;
}

/** What BOARDEXPORT's form submits. */
export interface BoardExportChoice {
  readonly format: PcbBoardFormat;
  /** The layers a PDF shows; null for all. DXF and DWG take every layer. */
  readonly layers: readonly string[] | null;
}

export interface OutputsHost {
  readonly annotation: AnnotationHost;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Whether this tab holds the edit lease; without it the design keeps its fab and turns, and the BOM cannot change. */
  editing(): boolean;
  /** A line in the command log, from its message key and values. */
  say(key: string, ...values: (string | number)[]): void;
  /** The drawing's name, the files' stem. */
  drawingName(): string;
  /** The boards of the implementation in view (multi-board PRD D32), and which of them the page is about. */
  boards(): readonly OutputBoard[];
  board(): number | undefined;
  /** A file the browser downloads. */
  download(file: Blob, name: string): void;
}

const naturally = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** A part's parameters as the BOM shows them: the component's, with the part's own over them. */
export const bomParameters = (part: PcbBomPart): Record<string, string> => {
  const merged: Record<string, string> = { ...part.defaults };
  for (const [name, value] of Object.entries(part.parameters)) merged[name] = value;
  return merged;
};

/** The BOM's groups (F5): one per component, footprint and parameters, in the order of their first designator. */
export function bomGroups(parts: readonly PcbBomPart[]): BomGroup[] {
  const groups = new Map<string, { component: string; footprint: string; parameters: Record<string, string>; parts: PcbBomPart[] }>();
  for (const part of parts) {
    const parameters = bomParameters(part);
    const key = JSON.stringify([part.component, part.footprint, Object.entries(parameters).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { component: part.component, footprint: part.footprint, parameters, parts: [part] });
    else group.parts.push(part);
  }
  return [...groups.entries()]
    .map(([key, group]) => {
      const sorted = [...group.parts].sort((a, b) => naturally(a.designator, b.designator));
      return {
        key,
        component: group.component,
        footprint: group.footprint,
        parameters: group.parameters,
        designators: sorted.map((part) => part.designator),
        parts: sorted.map((part) => part.part),
        unplaced: sorted.every((part) => !part.placed),
      };
    })
    .sort((a, b) => naturally(a.designators[0] ?? '', b.designators[0] ?? ''));
}

/** The parameter names the BOM's columns show: Value first, then the others in order. */
export function bomColumns(groups: readonly BomGroup[]): string[] {
  const names = new Set<string>();
  for (const group of groups) for (const name of Object.keys(group.parameters)) names.add(name);
  return [...names].sort((a, b) => (a === 'Value' ? -1 : b === 'Value' ? 1 : naturally(a, b)));
}

/** A drawing's name as a file's stem: no characters a file system refuses. */
export const fileStem = (name: string): string => name.replace(/\.(dwg|dxf)$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'board';

/** The facts of several boards as one form shows them: the first one's fab, every footprint, and no outline when one board has none. */
function joinedFacts(all: readonly PcbFabFacts[]): PcbFabFacts | null {
  if (all.length < 2) return all[0] ?? null;
  const footprints = [...new Set(all.flatMap((facts) => facts.footprints))].sort(naturally);
  const total = (of: (facts: PcbFabFacts) => number): number => all.reduce((sum, facts) => sum + of(facts), 0);
  return {
    ...all[0],
    footprints,
    parts: total(({ parts }) => parts),
    below: total(({ below }) => below),
    unplated: total(({ unplated }) => unplated),
    outlined: all.every((facts) => facts.outlined),
  };
}

export class PcbOutputs {
  /** FAB's form: open, its facts (null while read), what DRC found, and a run. */
  readonly fabOpen = signal(false);
  /** The boards the form can make files for; a choice between them only when there are several. */
  readonly fabBoards = signal<readonly OutputBoard[]>([]);
  /** The board its files are made for; null for every board, each in a folder of its own (D32). */
  readonly fabBoard = signal<number | null>(null);
  private readonly boardFacts = signal<ReadonlyMap<number, PcbFabFacts> | null>(null);
  readonly fabFacts = computed<PcbFabFacts | null>(() => {
    const facts = this.boardFacts();
    return facts === null ? null : joinedFacts(this.chosen().flatMap(({ id }) => facts.get(id) ?? []));
  });
  /** The boards among them that have no outline, by name: a fab can't make those. */
  readonly fabBare = computed<readonly string[]>(() => this.chosen().flatMap(({ id, name }) => (this.boardFacts()?.get(id)?.outlined === false ? [name] : [])));
  readonly fabChecks = signal<FabChecks | null>(null);
  readonly busy = signal(false);
  /** The BOM editor: open, and the parts (null while read). */
  readonly bomOpen = signal(false);
  readonly bomParts = signal<readonly PcbBomPart[] | null>(null);
  /** BOARDEXPORT's form, with the board's layers. */
  readonly exportOpen = signal(false);

  constructor(private readonly host: OutputsHost) {}

  /** The boards the files are made for. */
  private chosen(): readonly OutputBoard[] {
    const board = this.fabBoard();
    return board === null ? this.fabBoards() : this.fabBoards().filter(({ id }) => id === board);
  }

  /** Whether the boards' names are needed to tell their files apart. */
  private several(): boolean {
    return this.host.boards().length > 1;
  }

  async openFab(): Promise<void> {
    this.fabChecks.set(null);
    this.fabOpen.set(true);
    await this.readFacts(this.host.boards());
  }

  /** The facts of these boards, the one in view chosen. */
  private async readFacts(boards: readonly OutputBoard[]): Promise<void> {
    this.boardFacts.set(null);
    this.fabBoards.set(boards);
    this.fabBoard.set(this.host.board() ?? boards[0]?.id ?? null);
    const read = new Map<number, PcbFabFacts>();
    for (const { id } of boards) {
      const { facts } = await this.host.annotation.ask({ kind: 'pcbFabFacts' }, id);
      if (facts !== null) read.set(id, facts);
    }
    this.boardFacts.set(read);
  }

  /**
   * The fab's files as one zip (F4). DRC runs first and what it found is said, without stopping the files: a fab checks again, and a
   * board with a known, accepted error is still made. The fab and the turns stay in the design, when this tab may change it. Every board at
   * once has a folder each, with the parts list of them all beside those (multi-board PRD D32).
   */
  async makeFab(choice: FabChoice, now: Date = new Date()): Promise<readonly FabFile[] | null> {
    if (this.busy()) return null;
    this.busy.set(true);
    try {
      const boards = this.chosen();
      const ids = new Set(boards.map(({ id }) => id));
      const { markers } = await this.host.annotation.ask({ kind: 'pcbErc' });
      // What is wrong on a board that isn't made doesn't count.
      const open = markers.filter((marker) => marker.excluded === null && (marker.board === null || ids.has(marker.board)));
      const checks = { errors: open.filter((marker) => marker.severity === 'error').length, warnings: open.filter((marker) => marker.severity === 'warning').length };
      this.fabChecks.set(checks);
      if (checks.errors + checks.warnings > 0) this.host.say('pcbFabChecks', checks.errors, checks.warnings);
      const stem = fileStem(this.host.drawingName());
      const stemOf = (board: OutputBoard): string => (this.several() ? `${stem}-${fileStem(board.name)}` : stem);
      const files: FabFile[] = [];
      for (const board of boards) {
        const made = await this.host.annotation.ask(
          {
            kind: 'pcbFab',
            request: {
              fab: choice.fab,
              name: stemOf(board),
              date: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
              version: '1',
              job: choice.job,
              bom: choice.bom,
              cpl: choice.cpl,
              ipcD356: choice.ipcD356,
              gerberX3: choice.gerberX3,
              ipc2581: choice.ipc2581,
              rotationOffsets: choice.rotationOffsets,
              bottomParts: choice.bottomParts,
            },
          },
          board.id,
        );
        files.push(...made.files.map((file) => (boards.length > 1 ? { ...file, name: `${fileStem(board.name)}/${file.name}` } : file)));
      }
      if (files.length === 0) {
        this.host.say('pcbFabEmpty');
        return files;
      }
      if (boards.length > 1 && choice.bom) {
        const { file } = await this.host.annotation.ask({ kind: 'pcbTotalBom', name: stem, fab: choice.fab }, boards[0].id);
        if (file !== null) files.push(file);
      }
      const name = `${boards.length === 1 ? stemOf(boards[0]) : stem}-${choice.fab}.zip`;
      const zip = await zipOf(files.map((file) => ({ name: file.name, blob: new Blob([file.text], { type: 'text/plain' }) })));
      this.host.download(zip, name);
      this.host.say('pcbFabMade', files.length, name);
      if (this.host.editing()) {
        const rotationOffsets = Object.entries(choice.rotationOffsets).map(([footprint, degrees]) => ({ footprint, degrees }));
        this.host.modify('pcbFab', [], { kind: 'pcb', board: boards[0].id, op: { op: 'fab', fab: choice.fab, boards: [...ids], rotationOffsets, bottomParts: choice.bottomParts } });
      }
      this.fabOpen.set(false);
      return files;
    } finally {
      this.busy.set(false);
    }
  }

  async openBom(): Promise<void> {
    this.bomParts.set(null);
    this.bomOpen.set(true);
    await this.readBom();
  }

  private async readBom(): Promise<void> {
    const { parts } = await this.host.annotation.ask({ kind: 'pcbBom' });
    this.bomParts.set(parts);
  }

  /** A parameter set for every part of the groups chosen (F5, D19), as one step; the list is read again after. */
  async editBom(edit: BomEdit): Promise<void> {
    if (!this.host.editing()) {
      this.host.say('pcbLibraryNotEditing');
      return;
    }
    const name = edit.name.trim();
    if (name === '' || edit.parts.length === 0) return;
    this.host.modify('pcbBom', [], { kind: 'pcb', op: { op: 'parameters', changes: edit.parts.map((part) => ({ part, name, value: edit.value })) } });
    await this.readBom();
  }

  /**
   * KICADEXPORT (§5.11 I6): the design as a KiCad project, one zip with the project's folder in it, named after the drawing. Its parts
   * go with it (a symbol library and a footprint folder), so KiCad opens it without our library. A KiCad project has one board: a design with
   * several becomes a project for each, every one with the whole schematic (multi-board PRD D32).
   */
  async exportKicad(): Promise<readonly FabFile[] | null> {
    if (this.busy()) return null;
    this.busy.set(true);
    try {
      const stem = fileStem(this.host.drawingName());
      const files: FabFile[] = [];
      for (const board of this.host.boards()) {
        const name = this.several() ? `${stem}-${fileStem(board.name)}` : stem;
        const made = await this.host.annotation.ask({ kind: 'pcbKicad', name }, board.id);
        files.push(...made.files.map((file) => ({ ...file, name: `${name}/${file.name}` })));
      }
      if (files.length === 0) {
        this.host.say('pcbFabEmpty');
        return files;
      }
      const zip = await zipOf(files.map((file) => ({ name: file.name, blob: new Blob([file.text], { type: 'text/plain' }) })));
      this.host.download(zip, `${stem}-kicad.zip`);
      this.host.say('pcbKicadMade', files.length, `${stem}-kicad.zip`);
      return files;
    } finally {
      this.busy.set(false);
    }
  }

  async openExport(): Promise<void> {
    this.exportOpen.set(true);
    const board = this.host.board();
    await this.readFacts(this.host.boards().filter(({ id }) => id === board));
  }

  /** The board as a drawing (F6), downloaded. */
  async exportBoard(choice: BoardExportChoice): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    try {
      const { parts } = await this.host.annotation.ask({ kind: 'pcbBoardExport', format: choice.format, layers: choice.format === 'pdf' ? choice.layers : null });
      if (parts === null) {
        this.host.say('pcbFabEmpty');
        return false;
      }
      const type = choice.format === 'pdf' ? 'application/pdf' : choice.format === 'dwg' ? 'application/acad' : 'application/dxf';
      const board = this.host.boards().find(({ id }) => id === this.host.board());
      const name = `${fileStem(this.host.drawingName())}-${board !== undefined && this.several() ? fileStem(board.name) : 'board'}.${choice.format}`;
      this.host.download(new Blob(parts as BlobPart[], { type }), name);
      this.host.say('pcbBoardExported', name);
      this.exportOpen.set(false);
      return true;
    } finally {
      this.busy.set(false);
    }
  }
}
