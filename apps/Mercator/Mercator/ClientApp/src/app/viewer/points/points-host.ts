import { signal } from '@angular/core';
import { formatDrawingLength, parseDrawingLength, type LengthScale } from '@mintplayer/mercator-core';
import type { PropertyChange } from '@mintplayer/mercator-snap';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import type { PointReading } from './drawing-points';
import type { ScreenBox } from './free-part';
import type { PointRow } from './point-rows';
import { PointTable, type PointColumn } from './point-table';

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
}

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
  readonly table = new PointTable();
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
    this.table.clear();
    this.changed();
    if (this.watching) this.page.send({ type: 'watchPoints', on: true });
  }

  /** Whether the window is open: the worker tells of the points only while it is. Asked again, it reads what it could not. */
  watch(on: boolean): void {
    this.watching = on;
    this.selectionChanged();
    if (this.ready) this.page.send({ type: 'watchPoints', on });
  }

  receive(message: Extract<ViewResponse, { type: 'points' | 'pointsFound' }>): void {
    if (message.type === 'pointsFound') {
      const found = this.finds.get(message.seq);
      this.finds.delete(message.seq);
      found?.(message.points);
      return;
    }
    this.table.apply(message.put, message.removed);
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

  /** What a cell shows; its field holds the same when it is changed. */
  text(point: PointRow, column: string): string {
    switch (column) {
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
    this.page.change(point, { key: ROWS[column], value });
    return true;
  }

  private changed(inList = false): void {
    if (this.following !== null) clearTimeout(this.following);
    this.following = null;
    this.revision.update((n) => n + 1);
    if (!inList) this.order.update((n) => n + 1);
    this.selectionChanged();
  }
}
