import { Injectable } from '@angular/core';
import { readClipboardInfo } from './clipboard-store';
import { typesItself } from './command-line.component';
import { CLIPBOARD_CHANNEL, ShapeClipboard, type ChannelLike } from './shape-clipboard';

/** The app's clipboard: IndexedDB, a `BroadcastChannel`, and the document's events. */
@Injectable({ providedIn: 'root' })
export class ShapeClipboardService extends ShapeClipboard {
  constructor() {
    super({
      read: readClipboardInfo,
      channel: typeof BroadcastChannel === 'undefined' ? null : (new BroadcastChannel(CLIPBOARD_CHANNEL) as ChannelLike),
      typesItself,
      newId: () => crypto.randomUUID(),
    });
    void this.start();
    if (typeof document === 'undefined') return;
    document.addEventListener('copy', (e) => this.onCopy(e as ClipboardEvent, false));
    document.addEventListener('cut', (e) => this.onCopy(e as ClipboardEvent, true));
    document.addEventListener('paste', (e) => this.onPaste(e as ClipboardEvent));
  }
}
