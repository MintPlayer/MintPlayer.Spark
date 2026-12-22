import { signal } from '@angular/core';
import { formatDrawingLength, parseDrawingLength, type LengthScale } from '@mintplayer/mercator-core';
import type { PropertyChange } from '@mintplayer/mercator-snap';
import type { JobField, PointField } from '@mintplayer/mercator-formats';
import type { SourceField } from './field-sources';
import { fieldTimeText } from './field-view';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import type { PointReading } from './drawing-points';
import type { ScreenBox } from './free-part';
import type { PointRow } from './point-rows';
import type { PointLabelNames } from './point-label-names';
import { isDoubtful, PointTable, type PointColumn } from './point-table';
import type { CodeChange } from './survey-codes.protocol';

// The page's side of the survey points (docs/mercator_surveying_PRD.md D4, D6): what the points window shows and changes, and
// the point a typed `#123` means.

/** What the points need of the viewer. */
export interface PointsPage {
  send(request: ViewRequest): void;
  /** Whether a layer's shapes can be changed here: an Edit layer, in a tab that edits. */
  mayEdit(layer: string): boolean;
  /** The panel's change to one entity, as one undoable command. */
  change(point: PointRow, change: PropertyChange): void;
  /** Goes to a point, and selects it. */
  show(point: PointRow): void;
  select(points: readonly PointRow[]): void;
  /** What is selected in the drawing, points or not. */
  selection(): ReadonlySet<string>;
  scale(): LengthScale;
  /** What the layers of the point labels are called, for a point that has none of them yet. */
  pointLabels(): PointLabelNames;
  /** The field data of a source the drawing keeps (docs/mercator_field_notes_PRD.md D44); null when there is none, or not for this user. */
  fieldOf(source: string): Promise<SourceField | null>;
}

/** What a point's field data marks in its row: that the surveyor noted something on it, and that it has photographs (D51). */
export interface FieldMarks {
  readonly notes: boolean;
  readonly photographs: boolean;
}

const NO_MARKS: FieldMarks = { notes: false, photographs: false };

/** The columns that are changed in their cell. */
export const EDITABLE_COLUMNS = ['number', 'code', 'height'] as const satisfies readonly PointColumn[];
export type EditableColumn = (typeof EDITABLE_COLUMNS)[number];
export const isEditableColumn = (column: string): column is EditableColumn => (EDITABLE_COLUMNS as readonly string[]).includes(column);

/** The properties' rows the columns stand for. */
const ROWS: Readonly<Record<EditableColumn, string>> = { number: 'pointNumber', code: 'comment', height: 'pointHeight' };

/** How often the window follows while the drawing's points are read, in ms: each time it sorts them all. */
const FOLLOW = 300;

/** The number in a typed `#123`; null for anything else. `#3,4` and `#3<45` are coordinates (AutoCAD's absolute ones). */
export function typedPointNumber(text: string): string | null {
  const match = /^#([^,<]+)$/u.exec(text.trim());
  const number = match?.[1].trim() ?? '';
  return number === '' ? null : number;
}

export class PointsHost {
  readonly table = new PointTable((row) => this.pointField(row));
  /** The field data of each source the points name, as it is read (D44): null for a source without any. */
  private readonly fields = new Map<string, JobField | null>();
  private readonly fieldsAsked = new Set<string>();
  /** Goes up when the table changed. */
  readonly revision = signal(0);
  /** Goes up when the list is sorted anew: not for a change made in it, which would take the row away from under the user. */
  readonly order = signal(0);
  /** Where the window is on the screen: the view goes to a point beside it. */
  window: () => ScreenBox | null = () => null;
  readonly reading = signal<PointReading | null>(null);
  readonly failed = signal(false);
  /** The selected points, while the window is open. */
  readonly selected = signal<readonly string[]>([]);
  /** Only the points with a mark that says to look at them are listed (survey upload PRD D11). Here, not in the window, so a notice can set it. */
  readonly onlyDoubtful = signal(false);
  /** How many marked points the drawing had when it was opened; 0 when there are none, or once the user has seen the notice. */
  readonly doubtNotice = signal(0);
  private watching = false;
  private ready = false;
  private following: ReturnType<typeof setTimeout> | null = null;
  /** The point that was changed in the list, until the worker tells of it. */
  private changing: string | null = null;
  private asked = 0;
  private readonly finds = new Map<number, (points: readonly PointRow[]) => void>();

  constructor(private readonly page: PointsPage) {}

  /** The drawing has opened, again perhaps: the window starts anew. */
  opened(): void {
    this.ready = true;
    this.onlyDoubtful.set(false);
    this.doubtNotice.set(0);
    this.table.clear();
    this.fields.clear();
    this.fieldsAsked.clear();
    this.changed();
    if (this.watching) this.page.send({ type: 'watchPoints', on: true });
  }

  /** Whether the window is open: the worker tells of the points only while it is. Asked again, it reads what it could not. */
  watch(on: boolean): void {
    this.watching = on;
    this.selectionChanged();
    if (this.ready) this.page.send({ type: 'watchPoints', on });
  }

  /** Asks how many points of a sketch are marked; `doubtNotice` has the answer. Only a reader who can change points asks: the window has no use for them otherwise. */
  countDoubts(owner: string): void {
    this.page.send({ type: 'countDoubts', owner });
  }

  /** The notice's "Show": lists the marked points alone, and takes the notice away. */
  showDoubtful(): void {
    this.onlyDoubtful.set(true);
    this.doubtNotice.set(0);
  }

  receive(message: Extract<ViewResponse, { type: 'points' | 'pointsFound' | 'doubtsCounted' }>): void {
    if (message.type === 'doubtsCounted') {
      this.doubtNotice.set(message.count);
      return;
    }
    if (message.type === 'pointsFound') {
      const found = this.finds.get(message.seq);
      this.finds.delete(message.seq);
      found?.(message.points);
      return;
    }
    this.table.apply(message.put, message.removed);
    this.readFields(message.put);
    this.reading.set(message.reading);
    this.failed.set(message.failed);
    if (message.reading === null) {
      const own = message.removed.length === 0 && message.put.length === 1 && message.put[0].handle === this.changing;
      this.changing = null;
      this.changed(own);
    } else this.following ??= setTimeout(() => this.changed(), FOLLOW);
  }

  /** The points with this number, as the drawing has them now. */
  find(number: string): Promise<readonly PointRow[]> {
    const seq = ++this.asked;
    return new Promise((resolve) => {
      this.finds.set(seq, resolve);
      this.page.send({ type: 'findPoints', seq, number });
    });
  }

  /** The drawing's points read from a source, in the order they were drawn (the job's report, docs/mercator_field_notes_PRD.md D52). */
  ofSource(source: string): Promise<readonly PointRow[]> {
    const seq = ++this.asked;
    return new Promise((resolve) => {
      this.finds.set(seq, resolve);
      this.page.send({ type: 'sourcePoints', seq, source });
    });
  }

  show(point: PointRow): void {
    this.page.show(point);
    this.selectionChanged();
  }

  select(points: readonly PointRow[]): void {
    this.page.select(points);
    // Also when it was refused: the list marked the rows already.
    this.selectionChanged();
  }

  selectionChanged(): void {
    if (this.watching) this.selected.set([...this.page.selection()].filter((handle) => this.table.get(handle) !== undefined));
  }

  mayEdit(point: PointRow): boolean {
    return this.page.mayEdit(point.layer);
  }

  /** A point's field data, once its source has been read (D44). */
  pointField(point: PointRow): PointField | undefined {
    const { source } = point;
    return source === undefined ? undefined : (this.fields.get(source.source)?.points.get(source.record) ?? undefined);
  }

  /** What the point's field data marks in its row (D51). */
  marks(point: PointRow): FieldMarks {
    const field = this.pointField(point);
    return field === undefined ? NO_MARKS : { notes: field.notes.length > 0, photographs: field.photographs.length > 0 };
  }

  /** A job was kept, which may be a newer version of a source: the sources are read again. */
  refreshFields(): void {
    const sources = [...this.fieldsAsked];
    this.fields.clear();
    this.fieldsAsked.clear();
    for (const source of sources) this.readField(source);
  }

  /** What a cell shows; its field holds the same when it is changed. */
  text(point: PointRow, column: string): string {
    switch (column) {
      case 'measured': {
        const measured = this.pointField(point)?.measured;
        return measured === null || measured === undefined ? '' : fieldTimeText(measured, false);
      }
      case 'number':
        return point.number;
      case 'code':
        return point.code;
      case 'height':
        return point.height === null ? '' : formatDrawingLength(point.height, this.page.scale());
      case 'x':
        return formatDrawingLength(point.x, this.page.scale());
      case 'y':
        return formatDrawingLength(point.y, this.page.scale());
      default:
        return '';
    }
  }

  /** Takes what was typed in a cell. False when it is no height; what did not change is no command. */
  change(point: PointRow, column: EditableColumn, text: string): boolean {
    const typed = text.trim();
    if (typed === this.text(point, column)) return true;
    const value = column === 'height' && typed !== '' ? parseDrawingLength(typed, this.page.scale()) : typed;
    if (value === null) return false;
    this.changing = point.handle;
    if (column === 'code' && point.doubts?.includes('code') === true) {
      // The surveyor has typed the code: the doubt about it is gone, in the same step.
      this.send([point], { code: typed, doubts: point.doubts.filter((doubt) => doubt !== 'code') }, 'changeCode');
      return true;
    }
    this.page.change(point, { key: ROWS[column], value });
    return true;
  }

  /** "Checked": the surveyor has looked at these points, so their marks go, as one undoable step. A point on a layer that can't be edited keeps its mark. */
  check(points: readonly PointRow[]): void {
    this.send(points.filter(isDoubtful), { doubts: [] }, 'checkPoints');
  }

  /** Sends the same change for each of the points, when any of them can be changed. */
  private send(points: readonly PointRow[], change: Omit<CodeChange, 'handle'>, name: string): void {
    // Asked once per layer: a refusal says so in the log.
    if ([...new Set(points.map(({ layer }) => layer))].some((layer) => this.page.mayEdit(layer))) this.page.send({ type: 'changeCodes', name, changes: points.map(({ handle }) => ({ handle, ...change })), pointLabels: this.page.pointLabels() });
  }

  /** Reads the field data of the sources these points name that hasn't been asked for yet; the list follows when it comes. */
  private readFields(points: readonly PointRow[]): void {
    for (const source of new Set(points.flatMap(({ source }) => (source === undefined ? [] : [source.source])))) this.readField(source);
  }

  private readField(source: string): void {
    if (this.fieldsAsked.has(source)) return;
    this.fieldsAsked.add(source);
    void this.page.fieldOf(source).then((read) => {
      if (!this.fieldsAsked.has(source)) return;
      this.fields.set(source, read?.field ?? null);
      if (read !== null) this.changed();
    });
  }

  private changed(inList = false): void {
    if (this.following !== null) clearTimeout(this.following);
    this.following = null;
    this.revision.update((n) => n + 1);
    if (!inList) this.order.update((n) => n + 1);
    this.selectionChanged();
  }
}
