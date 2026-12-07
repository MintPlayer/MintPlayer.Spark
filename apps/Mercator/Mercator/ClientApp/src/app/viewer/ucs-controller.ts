import { computed, signal } from '@angular/core';
import type { NamedUcs } from '@mintplayer/mercator-cad';
import { WORLD_UCS, isWorldUcs, type Ucs } from '@mintplayer/mercator-core';
import type { UcsOp } from '@mintplayer/mercator-snap';
import type { UcsAckResponse, UcsChange, UcsRefusal, UcsRequest, UcsStateResponse } from './worker/ucs-protocol';

// The page's coordinate systems (styles PRD D8-D10, D37, D38): the active system, the temporary one that is never saved, the
// history UCS Previous walks back, the axes drawn on the drawing, and the Plan view setting. The worker keeps the table
// and the header; this follows what it says, and asks through `post`.

const PLAN_KEY = 'mercator.planFollowsUcs';

/** Whether two systems are the same one: name, origin and angle (within a micro-unit and a micro-radian). */
export function sameUcs(a: Ucs, b: Ucs): boolean {
  return a.name === b.name && Math.abs(a.origin[0] - b.origin[0]) < 1e-9 && Math.abs(a.origin[1] - b.origin[1]) < 1e-9 && Math.abs(a.angle - b.angle) < 1e-9;
}

function loadPlanFollows(): boolean {
  try {
    return localStorage.getItem(PLAN_KEY) === '1';
  } catch {
    return false;
  }
}

export class UcsController {
  /** The drawing's named systems, from the worker. */
  readonly named = signal<readonly NamedUcs[]>([]);
  /** The active system the header holds. */
  readonly stored = signal<Ucs>(WORLD_UCS);
  /** Pythagoras' temporary system (D37): in front of the stored one, and never saved. */
  readonly temporary = signal<Ucs | null>(null);
  /** The system everything follows: the temporary one, else the stored one. */
  readonly active = computed<Ucs>(() => this.temporary() ?? this.stored());
  /** The axes drawn on the drawing through the origin, labelled X and Y (D38: pressing the indicator). */
  readonly axesShown = signal(false);
  /** Whether a change of the system turns the view with it (D9's setting). */
  readonly planFollows = signal(loadPlanFollows());
  /** What the view turns to when the system changes with `planFollows` on, or Plan view was asked: an angle, once. */
  readonly planRequest = signal<{ angle: number; n: number } | null>(null);

  private readonly history: Ucs[] = [];
  private seq = 0;
  private readonly waiting = new Map<number, (refused: UcsRefusal | null) => void>();
  private planCount = 0;

  /**
   * `post` sends a request to the worker; `say` puts a message (the key, without its `app.message` prefix) on the command line;
   * `editing` is whether this tab may change the drawing: without it the system is session-only, as the temporary one.
   */
  constructor(
    private readonly post: (request: UcsRequest) => void,
    private readonly say: (message: string) => void,
    private readonly editing: () => boolean,
  ) {}

  /** The worker's state (after opening, a command, an undo or a redo). */
  fromState(message: UcsStateResponse): void {
    const before = this.stored();
    this.named.set(message.named);
    this.stored.set(message.active);
    // The header moved under a temporary system (an undo): the temporary one is over.
    if (!sameUcs(before, message.active)) this.temporary.set(null);
  }

  fromAck(message: UcsAckResponse): void {
    this.waiting.get(message.seq)?.(message.refused);
    this.waiting.delete(message.seq);
  }

  /** Forgets the drawing's systems (it was closed or opened anew). */
  reset(): void {
    this.named.set([]);
    this.stored.set(WORLD_UCS);
    this.temporary.set(null);
    this.history.length = 0;
    this.axesShown.set(false);
  }

  /** The system's turn to show the view along its X axis (Plan view, D9). */
  planAngle(): number {
    return this.active().angle;
  }

  /** Asks the page to turn the view to the active system (the panel's Plan view, and `planFollows` after a change). */
  plan(): void {
    this.planRequest.set({ angle: this.planAngle(), n: ++this.planCount });
  }

  setPlanFollows(on: boolean): void {
    this.planFollows.set(on);
    try {
      localStorage.setItem(PLAN_KEY, on ? '1' : '0');
    } catch {
      // Storage is off: the setting lasts for the session.
    }
  }

  toggleAxes(): void {
    this.axesShown.update((shown) => !shown);
  }

  /** What a UCS command asks (`host.apply`): activate, save, restore, delete, World, Previous. */
  apply(op: UcsOp): void {
    switch (op.kind) {
      case 'ucs':
        this.make(op.ucs, op.temporary);
        return;
      case 'ucsSave': {
        const active = this.active();
        if (this.editing()) this.send({ kind: 'save', ucs: { name: op.name, origin: active.origin, angle: active.angle } });
        // The system keeps what it was and takes the name (AutoCAD's Save names the current one).
        this.make({ name: op.name, origin: active.origin, angle: active.angle }, !this.editing());
        return;
      }
      case 'ucsRestore': {
        const found = this.find(op.name);
        if (found === undefined) this.say('ucsUnknown');
        else this.make({ name: found.name, origin: found.origin, angle: found.angle }, false);
        return;
      }
      case 'ucsDelete': {
        const found = this.find(op.name);
        if (found === undefined) this.say('ucsUnknown');
        else this.remove(found.handle);
        return;
      }
      case 'ucsWorld':
        this.make(WORLD_UCS, false);
        return;
      case 'ucsPrevious': {
        const previous = this.history.pop() ?? WORLD_UCS;
        this.make(previous, previous.name === null && !isWorldUcs(previous), false);
        return;
      }
    }
  }

  /** Makes a system active, by its name (the panel). */
  activate(handle: string): void {
    const found = this.named().find((system) => system.handle === handle);
    if (found !== undefined) this.make({ name: found.name, origin: found.origin, angle: found.angle }, false);
  }

  rename(handle: string, name: string): Promise<UcsRefusal | null> {
    return this.ask({ kind: 'rename', handle, name });
  }

  remove(handle: string): void {
    const found = this.named().find((system) => system.handle === handle);
    if (found === undefined) return;
    if (this.active().name !== null && this.active().name!.toUpperCase() === found.name.toUpperCase()) this.rememberActive();
    this.send({ kind: 'delete', handle });
  }

  private find(name: string): NamedUcs | undefined {
    return this.named().find((system) => system.name.toUpperCase() === name.toUpperCase());
  }

  private rememberActive(): void {
    this.history.push(this.active());
    if (this.history.length > 32) this.history.shift();
  }

  /**
   * Makes a system active. `temporary` ones are held by the page and never sent; the others go to the header (an unnamed one is
   * stored unnamed). Without the lease nothing is stored: the system is the page's for the session, as a temporary one.
   */
  private make(ucs: Ucs, temporary: boolean, remember = true): void {
    if (sameUcs(ucs, this.active())) return;
    if (remember) this.rememberActive();
    if (temporary || !this.editing()) {
      this.temporary.set(sameUcs(ucs, this.stored()) ? null : ucs);
    } else {
      this.temporary.set(null);
      if (!sameUcs(ucs, this.stored())) {
        this.send({ kind: 'activate', ucs });
        // Until the worker answers, the page already follows.
        this.stored.set(ucs);
      }
    }
    if (this.planFollows()) this.plan();
  }

  private ask(change: UcsChange): Promise<UcsRefusal | null> {
    return new Promise((resolve) => {
      const seq = ++this.seq;
      this.waiting.set(seq, resolve);
      this.post({ type: 'ucs', seq, change });
    });
  }

  private send(change: UcsChange): void {
    void this.ask(change);
  }
}
