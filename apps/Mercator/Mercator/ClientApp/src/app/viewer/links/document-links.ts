import { signal } from '@angular/core';
import { fromRecords, type CadDocument, type CadRecords } from '@mintplayer/mercator-cad';
import { BOARD_REFERENCE_PRESET, linkScale, linkShapeOf, linkShapes, type LinkedShapeNow, type Modification, type OutlineSource, type ReferenceChoice } from '@mintplayer/mercator-snap';
import { recordsOfDrawing } from '../../import/drawing-records';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { LinkFacts, LinkKind } from '../annotate/annotation.protocol';
import { LiveChannels, type SavedOps } from './live-channels';

// A drawing's links on the page (docs/mercator_pcb_PRD.md §5.8 J5–J7, D22). A link pulls: the drawing that shows another document's
// content holds the link and updates itself, because the server never reads a drawing's content (D32). It updates when it opens, when
// the source is saved while both are open (the source's live channel), and on Update now. Each update is one step of this drawing's own
// undo; an update the user took back with Ctrl+Z is not done again until the source changes, so the link then says updates wait.

/** One of the user's drawings or PCB designs a link can copy from. */
export interface LinkSourceRow {
  /** The drawing's id, as a link names it. */
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** The server's drawing kind: Drawing or PcbDesign. */
  readonly kind: string;
  /** When its entities last changed (ISO 8601): what a link's copy is compared with. */
  readonly modifiedAt: string | null;
  /** The documents it copies from itself, as its last save said. */
  readonly links: readonly { readonly sourceId: string; readonly kind: LinkKind }[];
}

/** A link as the Links window shows it: what the drawing knows, and what the user's list says of the source now. */
export interface LinkRow extends LinkFacts {
  /** The source changed after the copy was taken: updates wait (frozen, or not yet taken). */
  readonly waiting: boolean;
  /** The source is no longer among the user's drawings: deleted, or no longer theirs. */
  readonly gone: boolean;
}

/** What the source picker chooses for: the board's edge (OUTLINE's Drawing option), a reference (XREF), or a design's enclosure (command UI PRD D56). */
export type LinkPurpose = 'outline' | 'reference' | 'enclosure';

export interface LinkPicker {
  readonly purpose: LinkPurpose;
  /** The drawings to choose from; null while they load. */
  readonly rows: readonly LinkSourceRow[] | null;
  /** XREF of a drawing, chosen: the layers it has, of which the reference shows those the user keeps checked. */
  readonly layers?: { readonly source: LinkSourceRow; readonly names: readonly string[] };
}

/** The question before printing or exporting a drawing whose links have conflicts (J7). */
export interface OutputAsk {
  /** The output's message key: print, export, fab files. */
  readonly action: string;
  readonly rows: readonly LinkRow[];
}

/** What the links need of the viewer. */
export interface LinksHost {
  readonly annotation: AnnotationHost;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Whether this tab holds the edit lease; without it, nothing changes. */
  editing(): boolean;
  /** A line in the command log, from its message key and values. */
  say(key: string, ...values: (string | number)[]): void;
  /** The open drawing's key, which is never its own source. */
  drawingKey(): string;
  /** The open drawing's units in a metre: a source's shapes are scaled to them. */
  unitsPerMetre(): number;
  /** Answers the command's form (OUTLINE's Drawing option, XREF). */
  answerDialog(answer: unknown): void;
  /** The drawing chosen for the design's enclosure is opened. */
  openEnclosure(key: string): void;
}

/** The source's records and the document made of them, read once for a pick. */
interface ReadSource {
  readonly records: CadRecords;
  readonly document: CadDocument;
}

const api = (path: string): string => `/api/mercator/${path}`;
export const linkKeyOf = (id: string): string => id.slice(id.lastIndexOf('/') + 1);
export const linkIdOf = (key: string): string => `drawings/${key}`;
const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** Whether a source's time is later than the copy's. */
export const isLater = (source: string | null, copied: string): boolean => {
  const now = Date.parse(source ?? '');
  const then = Date.parse(copied);
  return Number.isFinite(now) && (!Number.isFinite(then) || now > then);
};

/** A link's state from the drawing's facts and the user's list of drawings. */
export function linkRow(facts: LinkFacts, sources: ReadonlyMap<string, LinkSourceRow>): LinkRow {
  const source = sources.get(linkKeyOf(facts.sourceId));
  return { ...facts, gone: source === undefined, waiting: source !== undefined && isLater(source.modifiedAt, facts.modified) };
}

/** Whether a link needs the user's eye before an output: a conflict the drawing knows, a source gone, or updates that wait. */
export const hasConflict = (row: LinkRow): boolean => row.conflicts.length > 0 || row.gone || row.waiting;

/** The saves of a source that change what is drawn: an update reads the source again only for those. */
export const changesEntities = (ops: SavedOps): boolean => ops.some((op) => op.op !== 'head' && op.cell !== null && op.cell !== undefined);

export class DocumentLinks {
  readonly rows = signal<readonly LinkRow[]>([]);
  readonly picker = signal<LinkPicker | null>(null);
  readonly asking = signal<OutputAsk | null>(null);
  /** A source is being read and copied. */
  readonly busy = signal(false);
  /** The user's drawings and PCB designs, by key, as last listed; empty until then. */
  readonly sources = signal<ReadonlyMap<string, LinkSourceRow>>(new Map());
  // A save that changes drawn entities; a link's own bookkeeping (head records only) wakes nothing.
  private readonly channels = new LiveChannels((key) => void this.update(linkIdOf(key), true), changesEntities);
  private askAnswer: ((go: boolean) => void) | null = null;
  private stopped = false;
  /** XREF of a drawing whose layers the picker shows: the source as it was read. */
  private pendingReference: { readonly row: LinkSourceRow; readonly read: ReadSource } | null = null;

  constructor(private readonly host: LinksHost) {}

  /** The user's drawings and PCB designs, by key, with their times. */
  async readSources(): Promise<ReadonlyMap<string, LinkSourceRow>> {
    const lists = await Promise.all(
      ['Drawing', 'PcbDesign'].map(async (kind) => {
        const response = await fetch(api(`drawings?kind=${kind}`));
        if (!response.ok) return [];
        const { drawings } = (await response.json()) as {
          drawings: { key: string; name: string; kind: string; modifiedAt?: string | null; entitiesModifiedAt?: string | null; links?: LinkSourceRow['links'] }[];
        };
        // When the entities last changed, not the last save (the settle rule): a link's own bookkeeping never makes its source look changed.
        return drawings.map((row) => ({ id: linkIdOf(row.key), key: row.key, name: row.name, kind: row.kind, modifiedAt: row.entitiesModifiedAt ?? row.modifiedAt ?? null, links: row.links ?? [] }));
      }),
    );
    const sources = new Map(lists.flat().map((row) => [row.key, row]));
    this.sources.set(sources);
    return sources;
  }

  /**
   * The tab took the edit lease on the open drawing: each link whose source changed since its copy is updated (J5: a link updates when
   * the drawing opens). Without the lease the links only show that updates wait.
   */
  async updateWaiting(): Promise<void> {
    await this.refresh();
    if (!this.host.editing()) return;
    for (const sourceId of new Set(this.rows().filter((row) => row.waiting && !row.frozen && !row.gone).map((row) => row.sourceId))) {
      await this.update(sourceId, true);
    }
  }

  /**
   * The links as the drawing holds them now, and the sources' state. The page calls this and the methods below without waiting, so
   * none of them rejects: a list that fails to come keeps the rows as they were, and the next edit or save reads them again.
   */
  async refresh(): Promise<void> {
    try {
      const [{ links }, sources] = await Promise.all([this.host.annotation.ask({ kind: 'links' }), this.readSources()]);
      this.rows.set(links.map((facts) => linkRow(facts, sources)));
      this.listen();
    } catch {
      // The rows stay as they were.
    }
  }

  /**
   * After an edit: the drawing's links read again from the worker. The user's list is read again only when a source came or went, so
   * an edit costs no request; a new link's source is listened to from then on.
   */
  async afterEdit(): Promise<void> {
    const asked = await this.host.annotation.ask({ kind: 'links' }).catch(() => null);
    if (asked === null) return;
    const { links } = asked;
    const known = new Set(this.rows().map((row) => row.sourceId));
    const now = new Set(links.map((link) => link.sourceId));
    if (known.size !== now.size || [...now].some((id) => !known.has(id))) {
      await this.refresh();
      return;
    }
    this.rows.set(links.map((facts) => linkRow(facts, this.sources())));
  }

  /** The drawing the next pick of an outline takes, without asking (the outline hint's "From the enclosure"); null asks. */
  private outlineFrom: string | null = null;

  /** OUTLINE's Drawing option asks for a drawing: the picker opens on the user's drawings. */
  pickOutlineSource(): void {
    const row = this.outlineFrom === null ? undefined : this.sources().get(this.outlineFrom);
    this.outlineFrom = null;
    if (row === undefined) void this.openPicker('outline');
    else {
      this.picker.set({ purpose: 'outline', rows: [row] });
      void this.chosen(row);
    }
  }

  /** The next OUTLINE takes its shapes from this drawing (command UI PRD D56). */
  takeOutlineFrom(key: string): void {
    this.outlineFrom = key;
  }

  /** The design's enclosure is chosen among the user's drawings (D56). */
  pickEnclosure(): void {
    void this.openPicker('enclosure');
  }

  /**
   * The board of a design shown in this drawing at its origin, as XREF does, when the drawing does not show it yet (D56): what the design's
   * Enclosure tab opened this drawing for. Answers whether it was put there.
   */
  async showBoard(designKey: string): Promise<boolean> {
    await this.refresh();
    const row = this.sources().get(designKey);
    if (!this.host.editing() || row?.kind !== 'PcbDesign' || this.rows().some((link) => link.kind === 'reference' && link.sourceId === row.id)) return false;
    this.busy.set(true);
    try {
      const choice = this.referenceChoice(row, [], BOARD_REFERENCE_PRESET, await this.readSource(row.key));
      this.host.modify('linkAttach', [], { kind: 'link', op: { op: 'attach', ...choice } });
    } catch {
      this.host.say('linkSourceUnreadable', row.name);
      return false;
    } finally {
      this.busy.set(false);
    }
    await this.refreshSoon();
    return true;
  }

  private async openPicker(purpose: LinkPurpose): Promise<void> {
    this.picker.set({ purpose, rows: null });
    const sources = await this.readSources().catch(() => null);
    if (sources === null) {
      // The list did not come: the command's form is answered as dismissed, and the user told why.
      if (this.picker()?.purpose !== purpose) return;
      this.dismissed();
      this.host.say('linkSourcesUnreadable');
      return;
    }
    const self = this.host.drawingKey();
    // The board's edge comes from a drawing, and an enclosure is one; a reference shows a drawing or a PCB design. Never the drawing itself.
    const rows = [...sources.values()].filter((row) => row.key !== self && (purpose === 'reference' || row.kind === 'Drawing')).sort((a, b) => a.name.localeCompare(b.name));
    if (this.picker()?.purpose === purpose) this.picker.set({ purpose, rows });
  }

  /** XREF asks for a document: the picker opens on the user's drawings and PCB designs. */
  pickReferenceSource(): void {
    void this.openPicker('reference');
  }

  /**
   * The picker's choice. For the board's edge, the drawing's closed shapes go to OUTLINE. For a reference of a PCB design, its board
   * (J4's preset) goes to XREF; of a drawing, the picker shows the drawing's layers first.
   */
  async chosen(row: LinkSourceRow): Promise<void> {
    const picker = this.picker();
    if (picker === null) return;
    if (picker.purpose === 'enclosure') {
      this.picker.set(null);
      this.host.openEnclosure(row.key);
      return;
    }
    this.busy.set(true);
    try {
      const read = await this.readSource(row.key);
      if (picker.purpose === 'outline') {
        this.picker.set(null);
        const source: OutlineSource = {
          sourceId: row.id,
          sourceName: row.name,
          modified: row.modifiedAt ?? new Date().toISOString(),
          unitsPerMm: this.host.unitsPerMetre() / 1000,
          shapes: linkShapes(read.document, this.host.unitsPerMetre()),
        };
        this.host.answerDialog(source);
        return;
      }
      if (row.kind === 'PcbDesign') {
        this.picker.set(null);
        this.host.answerDialog(this.referenceChoice(row, [], BOARD_REFERENCE_PRESET, read));
        return;
      }
      this.pendingReference = { row, read };
      const names = read.document.layers
        .entries()
        .map((layer) => layer.name)
        .sort((a, b) => a.localeCompare(b));
      this.picker.set({ ...picker, layers: { source: row, names } });
    } catch {
      this.picker.set(null);
      this.host.say('linkSourceUnreadable', row.name);
      this.host.answerDialog(null);
    } finally {
      this.busy.set(false);
    }
  }

  /** XREF of a drawing: the layers the reference shows, chosen. */
  layersChosen(layers: readonly string[]): void {
    const pending = this.pendingReference;
    this.pendingReference = null;
    this.picker.set(null);
    if (pending === null) return;
    this.host.answerDialog(layers.length === 0 ? null : this.referenceChoice(pending.row, layers, '', pending.read));
  }

  private referenceChoice(row: LinkSourceRow, layers: readonly string[], preset: string, read: ReadSource): ReferenceChoice {
    return { source: { id: row.id, name: row.name, modified: row.modifiedAt ?? new Date().toISOString() }, layers, preset, records: read.records };
  }

  /** The picker closed without a choice: the command's form is dismissed. */
  dismissed(): void {
    const picker = this.picker();
    this.picker.set(null);
    this.pendingReference = null;
    // The enclosure is no command's to choose: no form waits for it.
    if (picker !== null && picker.purpose !== 'enclosure') this.host.answerDialog(null);
  }

  /** Update now: the source read and copied again, whatever its time says. */
  updateNow(row: LinkRow): Promise<void> {
    return this.update(row.sourceId, false);
  }

  setFrozen(row: LinkRow, frozen: boolean): void {
    if (!this.host.editing()) return;
    if (row.kind === 'boardOutline') this.host.modify('linkFreeze', [], { kind: 'pcb', op: { op: 'outlineFreeze', sourceId: row.sourceId, frozen } });
    else this.host.modify('linkFreeze', [], { kind: 'link', op: { op: 'freeze', sourceId: row.sourceId, frozen } });
    void this.refreshSoon();
  }

  /** Detach: the link let go; what it copied stays as the drawing's own. */
  detach(row: LinkRow): void {
    if (!this.host.editing()) return;
    if (row.kind === 'boardOutline') this.host.modify('linkDetach', [], { kind: 'pcb', op: { op: 'outlineDetach', sourceId: row.sourceId } });
    else this.host.modify('linkDetach', [], { kind: 'link', op: { op: 'detach', sourceId: row.sourceId } });
    void this.refreshSoon();
  }

  /**
   * Every link of `sourceId` copied again from the source as it is now. `onlyLater` skips a link whose copy is as late as the source
   * (when it opens and when the source is saved); Update now does not.
   */
  async update(sourceId: string, onlyLater: boolean): Promise<void> {
    if (!this.host.editing()) return;
    const read = await Promise.all([this.readSources(), this.host.annotation.ask({ kind: 'links' })]).catch(() => null);
    if (read === null) return;
    const [sources, { links }] = read;
    const source = sources.get(linkKeyOf(sourceId));
    const due = links.filter((link) => link.sourceId === sourceId && !link.frozen && (!onlyLater || isLater(source?.modifiedAt ?? null, link.modified)));
    if (source === undefined || due.length === 0) {
      this.rows.set(links.map((facts) => linkRow(facts, sources)));
      return;
    }
    this.busy.set(true);
    try {
      const read = await this.readSource(source.key);
      const modified = source.modifiedAt ?? new Date().toISOString();
      for (const link of due) {
        if (link.kind === 'boardOutline') this.host.modify('linkUpdate', [], { kind: 'pcb', op: { op: 'outlineUpdate', sourceId, modified, shapes: this.shapesNow(read.document, link.handles) } });
      }
      // The worker updates every reference of the source in one step.
      if (due.some((link) => link.kind === 'reference')) this.host.modify('linkUpdate', [], { kind: 'link', op: { op: 'update', sourceId, modified, later: isLater(modified, sources.get(this.host.drawingKey())?.modifiedAt ?? ''), records: read.records } });
    } catch {
      this.host.say('linkSourceUnreadable', source.name);
    } finally {
      this.busy.set(false);
    }
    await this.refreshSoon();
  }

  /** The linked shapes as the drawing has them now, in this drawing's units; null for one it no longer has as a closed shape. */
  private shapesNow(document: CadDocument, handles: readonly string[]): LinkedShapeNow[] {
    const scale = linkScale(document, this.host.unitsPerMetre());
    const byHandle = new Map((document.modelSpace()?.entities ?? []).map((entity) => [hex(entity.handle), entity]));
    return handles.map((handle) => {
      const entity = byHandle.get(handle);
      return { handle, shape: entity === undefined ? null : linkShapeOf(entity, scale) };
    });
  }

  private async readSource(key: string): Promise<ReadSource> {
    const { records } = await recordsOfDrawing(key);
    return { records, document: fromRecords(records) };
  }

  /** The rows read again once the worker has the change; not once the drawing closed. */
  private async refreshSoon(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!this.stopped) await this.refresh();
  }

  /**
   * Asks first when the drawing's links have conflicts (J7): true to go on. The rows are read again first, so the question is about
   * the drawing as it is.
   */
  async askBefore(action: string): Promise<boolean> {
    await this.refresh();
    const rows = this.rows().filter(hasConflict);
    if (rows.length === 0) return true;
    this.askAnswer?.(false);
    this.asking.set({ action, rows });
    return new Promise<boolean>((resolve) => (this.askAnswer = resolve));
  }

  answerAsk(go: boolean): void {
    this.asking.set(null);
    const answer = this.askAnswer;
    this.askAnswer = null;
    answer?.(go);
  }

  /** Each source's live channel, so a save there shows here within a second (D22). */
  private listen(): void {
    this.channels.listen(new Set(this.rows().filter((row) => !row.gone).map((row) => linkKeyOf(row.sourceId))));
  }

  /** The page closed: the channels go. */
  stop(): void {
    this.stopped = true;
    this.channels.stop();
    this.answerAsk(false);
  }
}
