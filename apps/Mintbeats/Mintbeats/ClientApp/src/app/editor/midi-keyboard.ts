import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { EditorService } from './editor.service';

const NOTE_OFF = 0x80;
const NOTE_ON = 0x90;

/** What a message of a MIDI keyboard says about its keys; null when it is about something else. */
export function keyOf(data: ArrayLike<number> | null): { readonly key: number; readonly isDown: boolean } | null {
  if (data === null || data.length < 3) return null;
  const kind = data[0] & 0xf0;
  // Many keyboards say that a key is let go as a note without velocity.
  if (kind === NOTE_ON) return { key: data[1], isDown: data[2] > 0 };
  return kind === NOTE_OFF ? { key: data[1], isDown: false } : null;
}

/** A MIDI keyboard writes notes at the caret (docs/mintbeats_PRD.md D13); keys that are held together are a chord. Only where the browser has it. */
@Injectable()
export class MidiKeyboard {
  private readonly editor = inject(EditorService);
  readonly isPossible = 'requestMIDIAccess' in navigator;
  readonly on = signal(false);
  readonly refused = signal(false);
  private access: MIDIAccess | null = null;
  private readonly held = new Set<number>();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.disconnect());
  }

  async toggle(): Promise<void> {
    if (this.on()) return this.disconnect();
    try {
      this.access = await navigator.requestMIDIAccess();
      this.listen();
      // One that is plugged in later.
      this.access.onstatechange = () => this.listen();
      this.on.set(true);
      this.refused.set(false);
    } catch {
      this.refused.set(true);
    }
  }

  private listen(): void {
    this.access?.inputs.forEach((input) => (input.onmidimessage = ({ data }) => this.heard(data)));
  }

  private heard(data: Uint8Array | null): void {
    const key = keyOf(data);
    if (key === null) return;
    if (!key.isDown) {
      this.held.delete(key.key);
      return;
    }
    this.editor.key(key.key, this.held.size > 0);
    this.held.add(key.key);
  }

  private disconnect(): void {
    this.access?.inputs.forEach((input) => (input.onmidimessage = null));
    if (this.access !== null) this.access.onstatechange = null;
    this.access = null;
    this.held.clear();
    this.on.set(false);
  }
}
