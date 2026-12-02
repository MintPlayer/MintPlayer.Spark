import { computed, signal } from '@angular/core';

/** What a phase counts: bytes are shown as a size, items as a count; `none` counts nothing (a commit), so has no figure. */
export type SparkProgressUnit = 'bytes' | 'items' | 'none';

export type SparkProgressState = 'pending' | 'active' | 'done' | 'failed';

/** One step of a long task, such as reading a file, uploading it, or committing it. */
export interface SparkProgressPhase {
  readonly key: string;
  /** Shown as given: the caller translates it. */
  readonly label: string;
  readonly unit: SparkProgressUnit;
  readonly done: number;
  /** Null while unknown: the bar is indeterminate. */
  readonly total: number | null;
  readonly state: SparkProgressState;
}

export interface SparkProgressPhaseDefinition {
  key: string;
  label: string;
  unit?: SparkProgressUnit;
  total?: number | null;
}

/**
 * The phases of a long task and how far each is (D34 of docs/mercator_PRD.md): one model, so every long upload shows
 * its progress the same way, through `<spark-progress>`. The task reports into it; a phase is pending until started.
 */
export class SparkProgress {
  private readonly state = signal<readonly SparkProgressPhase[]>([]);

  /** The phases in their order. */
  readonly phases = this.state.asReadonly();

  /** The phase under way, else null. */
  readonly current = computed(() => this.state().find(p => p.state === 'active') ?? null);

  /** True once a phase failed. */
  readonly failed = computed(() => this.state().some(p => p.state === 'failed'));

  constructor(phases: readonly SparkProgressPhaseDefinition[]) {
    this.state.set(phases.map(p => ({ key: p.key, label: p.label, unit: p.unit ?? 'items', done: 0, total: p.total ?? null, state: 'pending' })));
  }

  /** Starts `key`; a total given replaces the one it had. */
  start(key: string, total?: number | null): void {
    this.patch(key, p => ({ ...p, state: 'active', total: total === undefined ? p.total : total }));
  }

  /** Reports how far `key` is, starting it if it was pending. */
  report(key: string, done: number, total?: number | null): void {
    this.patch(key, p => ({ ...p, state: p.state === 'pending' ? 'active' : p.state, done, total: total === undefined ? p.total : total }));
  }

  /** Ends `key`: its bar is full. */
  finish(key: string): void {
    this.patch(key, p => ({ ...p, state: 'done', done: p.total ?? p.done, total: p.total ?? p.done }));
  }

  /** Marks `key` failed, or the phase under way when no key is given. */
  fail(key?: string): void {
    const target = key ?? this.current()?.key;
    if (target !== undefined) this.patch(target, p => ({ ...p, state: 'failed' }));
  }

  private patch(key: string, change: (phase: SparkProgressPhase) => SparkProgressPhase): void {
    this.state.update(phases => phases.map(p => (p.key === key ? change(p) : p)));
  }
}

/** A phase's share done, 0 to 100; 0 while its total is unknown. */
export function sparkProgressPercent(phase: SparkProgressPhase): number {
  if (phase.state === 'done') return 100;
  if (phase.total === null || phase.total <= 0) return 0;
  return Math.min(100, Math.round((phase.done * 100) / phase.total));
}
