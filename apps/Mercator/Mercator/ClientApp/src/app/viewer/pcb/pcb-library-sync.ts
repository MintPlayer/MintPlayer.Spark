import { signal } from '@angular/core';
import type { PersistentObject } from '@mintplayer/ng-spark/models';
import type { SparkService } from '@mintplayer/ng-spark/services';
import type { DrawingImportService } from '../../import/drawing-import.service';
import { recordsOfDrawing } from '../../import/drawing-records';
import type { ComponentSource, Modification } from '@mintplayer/mercator-snap';
import { gatesOf, packagesOf, simulationAttribute, type ComponentGate, type ComponentPackage } from '../../pcb/pcb-component-rows';
import { partKey } from '../../pcb/pcb-parts';
import { isNewer, libraryVersion, partTimes, placeChoice } from '../../pcb/place-component';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { PcbComponentFacts, PcbPartExport } from '../annotate/annotation.protocol';

// A design and the user's library (docs/mercator_pcb_PRD.md §5.5 C9, D5). A design keeps its own copy of each component; when the
// library's is newer, the design says so when it opens, and "Update parts from library" makes the copies the library's version again.
// A copy changed in the design (BEDIT on its symbol or footprint) can go the other way: "Save to library" writes its blocks over the
// library's part drawings.

/** A design's component as the library dialog lists it. */
export interface LibraryRow {
  readonly libraryId: string;
  readonly name: string;
  /** The library's version is later than the copy's. */
  readonly newer: boolean;
  /** The design changed the copy. */
  readonly changed: boolean;
  /** The library no longer has the component (deleted, or not the user's): nothing to update from or save to. */
  readonly gone: boolean;
}

export type LibraryMode = 'update' | 'save';

/** Whether a row can take part: an update needs a newer library version, a save a change in the design; both need the library's. */
export const rowApplies = (mode: LibraryMode, row: LibraryRow): boolean => !row.gone && (mode === 'update' ? row.newer : row.changed);

/** What the library commands need of the viewer. */
export interface LibraryHost {
  readonly annotation: AnnotationHost;
  readonly spark: SparkService;
  readonly imports: DrawingImportService;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Whether this tab holds the edit lease; without it, nothing changes. */
  editing(): boolean;
  /** A line in the command log, from its message key and values. */
  say(key: string, ...values: (string | number)[]): void;
}

export class PcbLibrarySync {
  /** The open dialog's mode; null when it is closed. */
  readonly mode = signal<LibraryMode | null>(null);
  readonly rows = signal<readonly LibraryRow[] | null>(null);
  readonly busy = signal(false);
  /** A copy is changed in the design and not saved to the library: leaving the page reminds of it. */
  readonly unsaved = signal(false);

  constructor(private readonly host: LibraryHost) {}

  /** A design opened: it says which components the library has a newer version of. */
  async opened(): Promise<void> {
    const rows = await this.read();
    const newer = rows.filter((row) => row.newer && !row.gone);
    if (newer.length > 0) this.host.say('pcbLibraryNewer', newer.length, newer.map((row) => row.name).join(', '));
  }

  /** An edit happened: whether a copy is changed now, for the reminder on leaving. */
  async edited(): Promise<void> {
    const { components } = await this.host.annotation.ask({ kind: 'pcbComponents' });
    this.unsaved.set(components.some((component) => component.changedLocally && component.libraryId !== ''));
  }

  /** "Update parts from library" or "Save to library": the dialog, with the design's components. */
  async open(mode: LibraryMode): Promise<void> {
    if (!this.host.editing()) {
      this.host.say('pcbLibraryNotEditing');
      return;
    }
    this.rows.set(null);
    this.mode.set(mode);
    this.rows.set(await this.read());
  }

  close(): void {
    this.mode.set(null);
  }

  /** The dialog's answer: the chosen components updated or saved, one by one, each its own undoable step. */
  async apply(libraryIds: readonly string[]): Promise<void> {
    const mode = this.mode();
    if (mode === null || libraryIds.length === 0 || this.busy()) return;
    this.busy.set(true);
    try {
      if (mode === 'update') await this.update(libraryIds);
      else for (const id of libraryIds) await this.save(id);
      this.mode.set(null);
    } catch (error) {
      this.host.say('pcbLibraryFailed', error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
    await this.edited();
  }

  /** The design's components that came from the library, with what the library says of each. */
  private async read(): Promise<LibraryRow[]> {
    const { components } = await this.host.annotation.ask({ kind: 'pcbComponents' });
    const copies = components.filter((component) => component.libraryId !== '');
    this.unsaved.set(copies.some((component) => component.changedLocally));
    if (copies.length === 0) return [];
    const times = await partTimes();
    return Promise.all(copies.map(async (component) => this.row(component, await this.library(component.libraryId), times)));
  }

  private row(component: PcbComponentFacts, item: PersistentObject | null, times: ReadonlyMap<string, string>): LibraryRow {
    return {
      libraryId: component.libraryId,
      name: component.name,
      newer: item !== null && isNewer(libraryVersion(item, times), component.libraryModified),
      changed: component.changedLocally,
      gone: item === null,
    };
  }

  /** The library component, or null when the user's library no longer has it. */
  private async library(id: string): Promise<PersistentObject | null> {
    try {
      return await this.host.spark.get('pcbcomponent', id);
    } catch {
      return null;
    }
  }

  /**
   * Each chosen component's library version into the design: under the names of the copy's own blocks, which the worker redefines in
   * place (followups PRD D3, #879: the update used to make "C_0805 (2)" beside the old block), and otherwise under names the design
   * does not use yet.
   */
  private async update(libraryIds: readonly string[]): Promise<void> {
    const { blocks, components } = await this.host.annotation.ask({ kind: 'pcbComponents' });
    const own = new Set(components.filter((component) => libraryIds.includes(component.libraryId)).flatMap((component) => component.blocks));
    const taken = new Set(blocks.filter((block) => !own.has(block)));
    const times = await partTimes();
    const sources: ComponentSource[] = [];
    for (const id of libraryIds) {
      const item = await this.library(id);
      if (item === null) continue;
      const choice = await placeChoice(item, taken, times);
      for (const gate of choice.source.gates) taken.add(gate.block);
      for (const footprint of choice.source.footprints) taken.add(footprint.block);
      sources.push(choice.source);
    }
    // One undoable step for every component chosen (C9); the worker says how many components and placed gates it updated.
    if (sources.length > 0) this.host.modify('pcbUpdate', [], { kind: 'pcb', op: { op: 'update', sources } });
  }

  /**
   * A component's blocks over the library's part drawings (each replaced at its current version, so a change made there meanwhile
   * is refused, not lost), then the copy marked as the library's version.
   */
  private async save(libraryId: string): Promise<void> {
    const item = await this.library(libraryId);
    if (item === null) return;
    const { parts, simulation } = await this.host.annotation.ask({ kind: 'pcbExport', libraryId });
    const gates = gatesOf(item);
    const footprints = packagesOf(item).filter((pack) => pack.footprint !== null);
    for (const part of parts) {
      const id = this.drawingOf(part, gates, footprints);
      if (id === null) continue;
      const key = partKey(id);
      const { version } = await recordsOfDrawing(key);
      await this.host.imports.import(key, Number(version), new Blob([part.dxf as BlobPart]));
    }
    // The simulation model it was given here goes along (simulation PRD D20). The version is then that of the item as it is now.
    const attribute = simulation === null ? null : simulationAttribute(item, simulation);
    if (attribute !== null) await this.host.spark.update('pcbcomponent', item.id, { id: item.id, etag: item.etag, name: item.name, objectTypeId: item.objectTypeId, attributes: [attribute] });
    const saved = attribute === null ? item : ((await this.library(libraryId)) ?? item);
    const modified = libraryVersion(saved, await partTimes());
    this.host.modify('pcbSaved', [], { kind: 'pcb', op: { op: 'saved', libraryId, modified } });
    this.host.say('pcbLibrarySaved', item.name || libraryId);
  }

  /** The library drawing a block came from: a symbol's by its gate's name, a footprint's by its place. */
  private drawingOf(part: PcbPartExport, gates: readonly ComponentGate[], footprints: readonly ComponentPackage[]): string | null {
    if (part.kind === 'PcbSymbol') return gates.find((gate) => gate.name === part.gate)?.symbol ?? gates[part.index]?.symbol ?? null;
    return footprints[part.index]?.footprint ?? null;
  }
}
