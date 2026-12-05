import { signal } from '@angular/core';
import type { ClipboardInfo } from './clipboard-store';

// The page's side of the shape clipboard (docs/mercator_shortcuts_PRD.md D29, §4.6). The payload lives in IndexedDB, written
// by the worker; this holds what Paste needs to know, announces a copy to the other tabs, and puts a marker on the system
// clipboard when the browser's own copy or cut event fired.

export const CLIPBOARD_CHANNEL = 'mercator-clipboard';
/** The system clipboard's marker: the id of the copy it stands for. */
export const MARKER_TYPE = 'application/x-mercator-ref';

/** The part of a browser clipboard event the logic reads. */
export interface ClipboardEventLike {
  readonly target: EventTarget | null;
  readonly clipboardData: { setData(type: string, value: string): void; getData(type: string): string } | null;
  preventDefault(): void;
}

/** The part of a `BroadcastChannel` the logic uses. */
export interface ChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

/** What the viewer does for the clipboard events. `copy` returns how many shapes it copies (0: nothing selected). */
export interface ClipboardHandlers {
  copy(cut: boolean, id: string): number;
  paste(): void;
  /** A native paste whose clipboard is not Mercator's (D29). */
  foreign(): void;
}

/**
 * About 20 pixels of the view in drawing units, rounded to 1, 2 or 5 times a power of ten (D10).
 * TODO(M3): replace with `pasteOffset` of libs/mercator/core when it lands there.
 */
export function pasteStep(unitsPerPixel: number): number {
  const raw = 20 * unitsPerPixel;
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const exponent = Math.floor(Math.log10(raw));
  const mantissa = raw / 10 ** exponent;
  const rounded = mantissa < 1.5 ? 1 : mantissa < 3.5 ? 2 : mantissa < 7.5 ? 5 : 10;
  return rounded * 10 ** exponent;
}

export interface ShapeClipboardPorts {
  /** The stored metadata, read at start. */
  read: () => Promise<ClipboardInfo | null>;
  channel: ChannelLike | null;
  typesItself: (target: EventTarget | null) => boolean;
  newId: () => string;
}

/** The clipboard's logic, apart from the browser so it can be tested. */
export class ShapeClipboard {
  /** What Paste can paste: null when nothing was copied. */
  readonly available = signal<ClipboardInfo | null>(null);
  private handlers: ClipboardHandlers | null = null;
  private pasted: { id: string; n: number } | null = null;

  constructor(private readonly ports: ShapeClipboardPorts) {
    if (ports.channel !== null) {
      ports.channel.onmessage = (event) => {
        const info = event.data as ClipboardInfo | null;
        if (info !== null && typeof info === 'object' && typeof info.id === 'string') this.available.set(info);
      };
    }
  }

  /** Reads what an earlier session or another tab left. */
  async start(): Promise<void> {
    try {
      this.available.set(await this.ports.read());
    } catch {
      this.available.set(null);
    }
  }

  /** A copy is done (the payload is stored): this tab and the others learn of it, and the offset step starts over. */
  announce(info: ClipboardInfo): void {
    this.available.set(info);
    this.pasted = null;
    this.ports.channel?.postMessage(info);
  }

  /** The viewer handles the browser's copy, cut and paste events while attached; returns the detaching function. */
  attach(handlers: ClipboardHandlers): () => void {
    this.handlers = handlers;
    return () => {
      if (this.handlers === handlers) this.handlers = null;
    };
  }

  /** The browser's own copy (Ctrl/Cmd+C) or cut event. The marker goes on the system clipboard (D29). */
  onCopy(event: ClipboardEventLike, cut: boolean): void {
    if (this.handlers === null || this.ports.typesItself(event.target) || event.clipboardData === null) return;
    const id = this.ports.newId();
    const count = this.handlers.copy(cut, id);
    if (count === 0) return;
    event.clipboardData.setData('text/plain', `Mercator: ${count} shapes`);
    event.clipboardData.setData(MARKER_TYPE, id);
    // Without it the browser copies the page's own selection over the marker.
    event.preventDefault();
  }

  /** The browser's own paste event: ours when its marker is the copy this tab knows, else the user copied something else since (D29). */
  onPaste(event: ClipboardEventLike): void {
    const handlers = this.handlers;
    if (handlers === null || this.ports.typesItself(event.target) || event.clipboardData === null) return;
    const info = this.available();
    if (info === null) return;
    event.preventDefault();
    if (event.clipboardData.getData(MARKER_TYPE) === info.id) handlers.paste();
    else handlers.foreign();
  }

  /**
   * The offset of the next paste (D10): none unless the target drawing is the one the shapes came from, then one step more
   * each time, which starts over with the next copy.
   */
  nextOffset(drawingKey: string, unitsPerPixel: number): [number, number] {
    const info = this.available();
    if (info === null || info.drawingKey !== drawingKey) return [0, 0];
    this.pasted = this.pasted !== null && this.pasted.id === info.id ? { id: info.id, n: this.pasted.n + 1 } : { id: info.id, n: 1 };
    const step = pasteStep(unitsPerPixel) * this.pasted.n;
    return [step, step];
  }
}
