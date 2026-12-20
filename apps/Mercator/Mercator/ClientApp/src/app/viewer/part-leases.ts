import { computed, signal } from '@angular/core';
import type { HandleState } from '@mintplayer/mercator-cad';
import { SCHEMATIC, WHOLE } from './drawing-parts';
import type { HandleRange } from './view.protocol';

// The parts of a drawing that this tab holds (docs/mercator_PRD.md D4, docs/mercator_multi_board_PRD.md §8.2): it renews them, takes the ones that
// come free, and deals with the other tabs. One that the user wants to edit is asked of the tab that has it; one that a command needs is borrowed
// for that command. Before a part goes, the worker stops changing it and all its changes are saved. A board comes and goes with a save: that gives
// this tab the one it makes, and ends the lease of the one it deletes.

/** The lease of the part in view: asking for it, holding it (editing), held elsewhere, or asked of the holder. */
export type LeaseStatus = 'pending' | 'editing' | 'elsewhere' | 'asking';

/** The server's answer to a lease call. */
export interface LeaseAnswer {
  readonly held: readonly string[];
  readonly elsewhere: readonly { readonly part: string; readonly expires: string }[];
  readonly expires: string;
  readonly handles: HandleRange;
  /** The content's version, with a part the tab did not have before. */
  readonly version: number | null;
}

export interface LeaseCall {
  readonly parts?: readonly string[];
  /** What a part is asked for, or let go for: one lent for a command comes back. */
  readonly for?: 'edit' | 'command';
  readonly recipient?: string;
}

/** What the worker hears: the parts the tab has from now on, and those it no longer has. */
export interface PartsNews {
  readonly held: readonly string[];
  readonly lost: readonly string[];
  readonly version?: number | null;
  readonly handles?: HandleRange;
}

export interface PartLeasesHost {
  /** This tab's name. */
  readonly origin: string;
  /** Calls the server; the tab's name and its handles go along. */
  call(path: 'lease' | 'lease/request' | 'lease/release', call: LeaseCall): Promise<LeaseAnswer | null>;
  /** Tells the worker. */
  tell(news: PartsNews): void;
  /** Saves all that the worker did so far. False when it could not be saved. */
  saveAll(): Promise<boolean>;
  /** Whether the user sees this tab: not one behind another tab, or in a minimised window. */
  onScreen(): boolean;
  /** What this tab holds is not what it was. */
  changed(): void;
}

/** A lease lasts two minutes and is renewed every 30 s (D4). */
const LEASE_MS = 120_000;
const RENEW_MS = 30_000;
/** A call that failed is made again after this. */
const RETRY_MS = 5_000;
/** A part that was given to another tab is not taken back within this time: it may not have taken it yet. */
const GIVEN_MS = 10_000;
/** One that was lent for a command is. The other tab has to save in it. */
const LENT_MS = 15_000;
/** How long a command waits for the parts it borrows: then they are busy. */
const BORROW_MS = 8_000;

type Request = { readonly origin: string; readonly parts: readonly string[]; readonly purpose: string | null; readonly until: number };

export class PartLeases {
  private readonly held = signal<ReadonlySet<string>>(new Set());
  /** Parts another tab has for one command, with that tab: they come back by themselves, so to the user they are still here. */
  private readonly lent = signal<ReadonlyMap<string, string>>(new Map());
  /** Parts another tab holds. */
  readonly elsewhere = signal<ReadonlySet<string>>(new Set());
  private readonly asking = signal<ReadonlySet<string>>(new Set());
  /** Another tab's user wants to edit a part that is on screen here (D4's prompt). */
  readonly asked = signal<{ readonly origin: string; readonly part: string } | null>(null);
  private readonly inView = signal(WHOLE);
  /** The parts of every sketch on screen, that one's among them. */
  private visible: ReadonlySet<string> = new Set([WHOLE]);

  readonly status = computed<LeaseStatus>(() => {
    const part = this.inView();
    if (this.held().has(part) || this.lent().has(part)) return 'editing';
    return this.asking().has(part) ? 'asking' : this.elsewhere().has(part) ? 'elsewhere' : 'pending';
  });
  /** Whether this tab has what there is only one of: the whole drawing, or the design's schematic. */
  readonly leads = computed(() => [WHOLE, SCHEMATIC].some((part) => this.held().has(part) || this.lent().has(part)));

  private parts: readonly string[] = [WHOLE];
  /** Parts on their way to another tab: saved first, and renewed until then. */
  private readonly leaving = new Set<string>();
  /** Parts that went to another tab, and until when they are not taken back. */
  private readonly given = new Map<string, number>();
  /** When the leases of the other tabs end. */
  private readonly ends = new Map<string, number>();
  /** Parts borrowed for a command, with the tab they go back to. */
  private readonly borrowed = new Map<string, string>();
  /** The parts the command at work needs, and those of them it has asked for. */
  private needed = new Set<string>();
  private readonly sought = new Set<string>();
  /** A command is at work that needed parts of another tab. */
  private atWork = false;
  /** What other tabs asked for while it was lent or on its way to one. */
  private later: Request[] = [];
  /** The content's version when this tab got its last part. */
  private version: number | null = null;
  private handles: HandleRange | undefined;
  // One call at a time: a part that is let go while a renewal is on its way would be taken again by it.
  private calls: Promise<unknown> = Promise.resolve();
  /** The parts in the calls that have no answer yet: another tab may hear first that they are this one's. */
  private readonly awaited: (readonly string[])[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners: (() => void)[] = [];
  private stopped = false;
  private away = false;

  constructor(private readonly host: PartLeasesHost) {}

  /** Whether this tab holds any part, one that is on its way to another tab among them. */
  get any(): boolean {
    return this.held().size + this.leaving.size > 0;
  }

  holds(part: string): boolean {
    return this.held().has(part) || this.held().has(WHOLE);
  }

  /** Takes what is free of the drawing's parts. */
  start(parts: readonly string[], inView: string): void {
    this.parts = parts;
    this.show(inView, [inView]);
    void this.take();
  }

  /** The page is closing: it takes nothing any more, as nobody would let that go again. */
  leave(): void {
    this.away = true;
  }

  /** The browser kept the page, and shows it again. */
  comeBack(): void {
    this.away = false;
    void this.take();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.notify();
  }

  /**
   * The part in view: whether the user may edit is about this one. With sketches side by side there are more on screen. A user who leaves the part
   * that another tab asked for has answered.
   */
  show(part: string, visible: readonly string[]): void {
    this.inView.set(part);
    this.visible = new Set([part, ...visible]);
    const asked = this.asked();
    if (asked !== null && !this.visible.has(asked.part)) this.handOver();
  }

  /** The drawing's parts are these from now on: a board came or went. One that this tab deleted stays its own until that is saved. */
  change(parts: readonly string[]): void {
    const [before, now] = [new Set(this.parts), new Set(parts)];
    const [added, gone] = [parts.filter((part) => !before.has(part)), new Set([...before].filter((part) => !now.has(part)))];
    if (added.length + gone.size === 0) return;
    this.parts = parts;
    const stays = (part: string): boolean => !gone.has(part);
    for (const part of [...added, ...gone]) this.given.delete(part);
    for (const part of gone) this.needed.delete(part);
    this.notElsewhere(stays, []);
    // One that another tab made is that one's.
    const others = added.filter((part) => !this.held().has(part));
    if (others.length > 0) void this.take(others);
  }

  /**
   * The worker made these boards: new ones, or one it had deleted. They are this tab's, also one that was on its way to another tab: that one asks
   * again (`give`).
   */
  made(parts: readonly string[]): void {
    for (const part of parts) {
      this.leaving.delete(part);
      this.given.delete(part);
      this.borrowed.delete(part);
    }
    this.notElsewhere((part) => !parts.includes(part), parts);
  }

  /** Forgets what other tabs have to do with some parts. */
  private notElsewhere(stays: (part: string) => boolean, gained: readonly string[]): void {
    this.lent.set(new Map([...this.lent()].filter(([part]) => stays(part))));
    this.asking.set(new Set([...this.asking()].filter(stays)));
    this.set([...this.held(), ...gained], new Set([...this.elsewhere()].filter(stays)));
  }

  /** The calls that were made are answered: a save goes after them, so that none of them ends a lease the save gets. */
  quiet(): Promise<unknown> {
    return this.calls;
  }

  /** A save went through. It got this tab the free parts it changed (`gained`), and the ones it deleted have no lease any more. */
  saved(gained: readonly string[], gone: readonly string[]): void {
    // An undo may have brought one back while it was on its way: the next save makes that one again.
    const left = gone.filter((part) => !this.parts.includes(part));
    const own = gained.filter((part) => !this.leaving.has(part) && !this.given.has(part));
    if (left.length + own.length === 0) return;
    this.set([...this.held()].filter((part) => !left.includes(part)).concat(own), new Set([...this.elsewhere()].filter((part) => !own.includes(part))));
    this.answerLater();
  }

  /** Nothing waits to be saved. A board that was made and taken back before a save is in none, so its lease is let go here. */
  settled(): void {
    const left = [...this.held()].filter((part) => !this.parts.includes(part) && !this.leaving.has(part));
    if (left.length === 0) return;
    this.set([...this.held()].filter((part) => !left.includes(part)), this.elsewhere());
    void this.call('lease/release', { parts: left });
  }

  /** "Edit here": the part in view, when it is free, or else asked of the tab that holds it. */
  async ask(): Promise<void> {
    const part = this.inView();
    this.asking.update((parts) => new Set([...parts, part]));
    this.given.delete(part);
    await this.call('lease/request', { parts: [part], for: 'edit' });
  }

  /** The user lets the other tab edit the part it asked for. */
  handOver(): void {
    const asked = this.asked();
    this.asked.set(null);
    if (asked !== null) void this.give([asked.part], asked.origin, false);
  }

  /** The user keeps editing: the other tab tries again when the lease would expire, and is refused. */
  keep(): void {
    this.asked.set(null);
  }

  /** Renews what this tab holds and takes what is free. */
  take(parts: readonly string[] = this.parts): Promise<unknown> {
    const now = Date.now();
    for (const [part, until] of this.given) if (until <= now) this.given.delete(part);
    const wanted = [...new Set([...parts, ...this.held()])].filter((part) => !this.given.has(part));
    if (wanted.length === 0) {
      this.schedule();
      return Promise.resolve();
    }
    return this.call('lease', { parts: wanted });
  }

  /**
   * A command needs parts that another tab holds. What it got of them: all there still are, or nothing. When two tabs do so at once, and each has what the other
   * needs, one goes first (`requested`), and the other after it. A tab that has lent something lets that command finish before it asks anything.
   */
  async borrow(parts: readonly string[]): Promise<PartsNews> {
    const needed = (this.needed = new Set(parts));
    const missing = (): string[] => [...needed].filter((part) => !this.holds(part));
    const until = Date.now() + BORROW_MS;
    this.atWork = true;
    this.sought.clear();
    // A whole drawing is another tab's to edit: nobody changes it from beside.
    while (!parts.includes(WHOLE) && missing().length > 0 && Date.now() < until && !this.stopped) {
      // What is lent comes back by itself, and what is on its way to another tab is asked for once it is there.
      const ask = this.lent().size > 0 ? [] : missing().filter((part) => !this.sought.has(part) && !this.leaving.has(part));
      for (const part of ask) {
        this.sought.add(part);
        this.given.delete(part);
      }
      if (ask.length > 0) await this.call('lease/request', { parts: ask, for: 'command' });
      else await this.nextChange(until - Date.now());
    }
    if (missing().length > 0) {
      this.commandDone();
      return { held: [], lost: [] };
    }
    return { held: [...needed], lost: [], version: this.version, handles: this.handles };
  }

  /** The command that borrowed is done: what it borrowed goes back once it is saved. */
  commandDone(): void {
    this.atWork = false;
    for (const owner of new Set(this.borrowed.values())) this.giveBack(owner);
    this.answerLater();
  }

  private giveBack(owner: string): void {
    const parts = [...this.borrowed].filter(([, from]) => from === owner).map(([part]) => part);
    for (const part of parts) {
      this.borrowed.delete(part);
      this.sought.delete(part);
    }
    void this.give(parts, owner, false);
  }

  /** What other tabs asked for at a moment that it could not be given. */
  private answerLater(): void {
    const now = Date.now();
    const later = this.later.filter(({ until }) => until > now);
    this.later = [];
    for (const request of later) this.requested(request);
  }

  /** Another tab's news from the live channel. */
  heard(news: 'request' | 'released' | 'taken', parts: readonly string[], origin: string | null, purpose: string | null, recipient: string | null): void {
    if (news === 'request') {
      if (origin !== null) this.requested({ origin, parts, purpose, until: Date.now() + BORROW_MS });
      return;
    }
    const others = parts.filter((part) => this.parts.includes(part));
    if (news === 'taken') {
      // What it asked for, it has.
      if (origin !== null) this.forgetLater(origin, parts);
      const lost = others.filter((part) => this.held().has(part));
      if (lost.length > 0) this.host.tell({ held: [], lost });
      this.set(
        [...this.held()].filter((part) => !lost.includes(part)),
        new Set([...this.elsewhere(), ...others.filter((part) => !this.lent().has(part))]),
      );
      for (const part of others) this.ends.set(part, Date.now() + LEASE_MS);
      this.schedule();
      return;
    }
    if (recipient !== null && recipient !== this.host.origin) return;
    const free = others.filter((part) => !this.held().has(part));
    const loan = recipient !== null && origin !== null && purpose === 'command';
    for (const part of free) this.given.delete(part);
    // A renewal may have taken it a moment before this news of it: it is a loan all the same.
    if (loan) for (const part of others) this.borrowed.set(part, origin);
    if (free.length === 0 && !loan) return;
    const taken = free.length > 0 ? this.take(free) : Promise.resolve();
    // It came too late for the command it was lent for.
    if (loan) void taken.then(() => !this.atWork && this.giveBack(origin));
  }

  private forgetLater(origin: string, parts: readonly string[]): void {
    this.later = this.later.flatMap((request) => {
      if (request.origin !== origin) return [request];
      const left = request.parts.filter((part) => !parts.includes(part));
      return left.length === 0 ? [] : [{ ...request, parts: left }];
    });
  }

  private requested(request: Request): void {
    const { origin, parts, purpose } = request;
    // Two commands that each need the other's parts: the tab whose name comes first goes first, unless it has lent something to the other already.
    // The other gives all it has for it, also what it had borrowed, and asks again.
    if (purpose === 'command' && this.atWork && this.host.origin < origin && ![...this.lent().values()].includes(origin)) {
      this.later.push(request);
      return;
    }
    this.giveBack(origin);
    // A part that is away for a moment is dealt with when it is back, and one that is about to be this tab's once it is.
    const soon = (part: string): boolean => !this.held().has(part) && this.awaited.some((asked) => asked.includes(part));
    if (parts.some((part) => this.lent().has(part) || this.leaving.has(part) || soon(part))) this.later.push(request);
    const own = parts.filter((part) => this.held().has(part) && !this.leaving.has(part));
    if (purpose === 'command') {
      void this.give(own, origin, true);
      return;
    }
    // A part on screen is the user's to give. Any other goes by itself: nobody is at work on it here.
    const onScreen = (part: string): boolean => this.visible.has(part) && this.host.onScreen();
    void this.give(
      own.filter((part) => !onScreen(part)),
      origin,
      false,
    );
    const shown = own.find(onScreen);
    if (shown !== undefined) this.asked.set({ origin, part: shown });
  }

  /** Gives parts to another tab: for good, or for one command. */
  private async give(given: readonly string[], recipient: string, back: boolean): Promise<void> {
    const parts = given.filter((part) => this.held().has(part) && !this.leaving.has(part));
    if (parts.length === 0) return;
    for (const part of parts) this.leaving.add(part);
    const rest = [...this.held()].filter((part) => !parts.includes(part));
    // One that was deleted is nobody's once that is saved.
    const there = parts.filter((part) => this.parts.includes(part));
    if (back) {
      this.lent.set(new Map([...this.lent(), ...there.map((part) => [part, recipient] as const)]));
      this.set(rest, this.elsewhere());
    } else this.set(rest, new Set([...this.elsewhere(), ...there]));
    // The worker first: a command from now on asks for the part. What it did before is saved while the part is still here.
    this.host.tell({ held: [], lost: parts });
    const saved = await this.host.saveAll();
    const going = parts.filter((part) => this.leaving.delete(part));
    if (!saved) {
      this.lent.set(new Map([...this.lent()].filter(([part]) => !going.includes(part))));
      this.set([...this.held(), ...going], new Set([...this.elsewhere()].filter((part) => !going.includes(part))));
      this.host.tell({ held: going, lost: [] });
      return;
    }
    const until = Date.now() + (back ? LENT_MS : GIVEN_MS);
    for (const part of going) this.given.set(part, until);
    if (going.length > 0) await this.call('lease/release', { parts: going, recipient, ...(back ? { for: 'command' as const } : {}) });
    this.schedule();
    // A command that waits may need it again.
    this.notify();
    // One that was deleted here and made again meanwhile (`made`) goes after all, with what was done to it.
    const again = parts.filter((part) => !going.includes(part));
    if (again.length > 0) this.requested({ origin: recipient, parts: again, purpose: back ? 'command' : 'edit', until: Date.now() + BORROW_MS });
  }

  private call(path: 'lease' | 'lease/request' | 'lease/release', call: LeaseCall): Promise<unknown> {
    const asked = path === 'lease/release' ? [] : (call.parts ?? []);
    this.awaited.push(asked);
    const heard = (): void => void this.awaited.splice(this.awaited.indexOf(asked), 1);
    const made = this.calls.then(async () => {
      if (this.stopped || this.away) return heard();
      try {
        const answer = await this.host.call(path, call);
        heard();
        if (answer !== null) this.answered(answer);
      } catch {
        // The server could not be reached. What is held is kept meanwhile; a release that failed leaves a lease that expires on its own.
        if (this.awaited.includes(asked)) heard();
        this.schedule(RETRY_MS);
      }
    });
    this.calls = made;
    return made;
  }

  private answered(answer: LeaseAnswer): void {
    if (this.stopped) return;
    // What is on its way to another tab was only renewed, also when it has been saved meanwhile: the call that lets it go comes after this answer.
    const held = answer.held.filter((part) => !this.leaving.has(part) && !this.given.has(part));
    const others = answer.elsewhere.map(({ part }) => part);
    const lost = [...others, ...(this.parts.includes(WHOLE) ? [] : [WHOLE])];
    if (answer.version !== null) this.version = Math.max(this.version ?? 0, answer.version);
    this.handles = answer.handles;
    const now = Date.now();
    // Both times are the server's, so a clock that is wrong here does not matter.
    for (const { part, expires } of answer.elsewhere) this.ends.set(part, now + LEASE_MS + Date.parse(expires) - Date.parse(answer.expires));
    this.lent.set(new Map([...this.lent()].filter(([part]) => !held.includes(part) && !others.includes(part))));
    // One that is borrowed goes back, and is still asked for then.
    this.asking.set(new Set([...this.asking()].filter((part) => !held.includes(part) || this.borrowed.has(part))));
    // The worker knows itself which boards it deleted.
    this.host.tell({ held: held.filter((part) => this.parts.includes(part)), lost, version: answer.version, handles: answer.handles });
    this.set(
      [...new Set([...[...this.held()].filter((part) => !others.includes(part)), ...held])],
      new Set([...[...this.elsewhere()].filter((part) => !held.includes(part)), ...others]),
    );
    if (this.asked() !== null && !this.holds(this.asked()!.part) && !this.lent().has(this.asked()!.part)) this.asked.set(null);
    this.schedule();
    this.answerLater();
  }

  private set(held: readonly string[], elsewhere: ReadonlySet<string>): void {
    this.held.set(new Set(held));
    this.elsewhere.set(elsewhere);
    this.host.changed();
    this.notify();
  }

  /** The next call: the renewal, or sooner when another tab's lease would end or a part it got may have been left. */
  private schedule(soonest = RENEW_MS): void {
    clearTimeout(this.timer);
    if (this.stopped) return;
    const now = Date.now();
    let at = now + soonest;
    for (const until of this.given.values()) at = Math.min(at, until + 100);
    for (const part of this.elsewhere()) at = Math.min(at, (this.ends.get(part) ?? Infinity) + 500);
    this.timer = setTimeout(() => void this.take(), Math.max(1_000, at - now));
  }

  private notify(): void {
    for (const listener of this.listeners.splice(0)) listener();
  }

  private nextChange(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(0, ms));
      this.listeners.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
