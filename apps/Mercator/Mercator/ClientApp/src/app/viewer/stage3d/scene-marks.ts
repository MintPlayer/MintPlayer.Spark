import { Injectable, signal } from '@angular/core';

// The layer of marks in the 3D windows (docs/mercator_3d_views_PRD.md D35): cameras and sections seen from outside. It is no part of the model, so no camera
// keeps it. One setting for all windows, which the browser remembers.

const KEY = 'mercator.view3d.marks';

export type MarksPart = 'on' | 'cameras' | 'sections';
type Marks = Readonly<Record<MarksPart, boolean>>;

const ALL: Marks = { on: true, cameras: true, sections: true };

function remembered(): Marks {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<MarksPart, unknown>> | null;
    return { on: kept?.on !== false, cameras: kept?.cameras !== false, sections: kept?.sections !== false };
  } catch {
    return ALL;
  }
}

@Injectable({ providedIn: 'root' })
export class SceneMarks {
  private readonly now = signal<Marks>(remembered());
  /** The switches as they stand. */
  readonly switches = this.now.asReadonly();

  readonly cameras = (): boolean => this.now().on && this.now().cameras;
  readonly sections = (): boolean => this.now().on && this.now().sections;

  set(part: MarksPart, on: boolean): void {
    this.now.update((now) => ({ ...now, [part]: on }));
    try {
      localStorage.setItem(KEY, JSON.stringify(this.now()));
    } catch {
      // A browser that keeps nothing: the next visit shows them all.
    }
  }
}
