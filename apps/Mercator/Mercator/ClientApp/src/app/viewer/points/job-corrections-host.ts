import { signal } from '@angular/core';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import type { JobPointMove, JobSwitchCheck, KeptJobs } from './job-switch.protocol';

// The page's side of a switch of a job's corrections (docs/mercator_field_scans_PRD.md D34): the corrections the drawing keeps, as its worker
// says them, and the questions the corrections window asks of it.

export type JobSwitched = Extract<ViewResponse, { type: 'jobSwitched' }>;

/** What the switch needs of the viewer. */
export interface JobSwitchPage {
  send(request: ViewRequest): void;
  /** The model's block record: the survey points are there. Null until a drawing has opened. */
  owner(): string | null;
}

export class JobCorrectionsHost {
  /** What the drawing keeps; none until it has opened. */
  readonly kept = signal<KeptJobs>([]);
  private asked = 0;
  private readonly checks = new Map<number, (check: JobSwitchCheck | null) => void>();
  private readonly switches = new Map<number, (done: JobSwitched) => void>();

  constructor(private readonly page: JobSwitchPage) {}

  /** The drawing has opened, again perhaps: what was asked of the one before gets no answer any more. */
  opened(): void {
    this.checks.forEach((answer) => answer(null));
    this.checks.clear();
    this.switches.forEach((answer, seq) => answer({ type: 'jobSwitched', seq, refused: 'failed', moved: 0 }));
    this.switches.clear();
  }

  receive(message: Extract<ViewResponse, { type: 'surveyJobs' | 'jobSwitchChecked' | 'jobSwitched' }>): void {
    switch (message.type) {
      case 'surveyJobs':
        this.kept.set(message.jobs);
        return;
      case 'jobSwitchChecked':
        this.checks.get(message.seq)?.(message.check);
        this.checks.delete(message.seq);
        return;
      case 'jobSwitched':
        this.switches.get(message.seq)?.(message);
        this.switches.delete(message.seq);
    }
  }

  /** Which of the points the drawing has where the job puts them; null when its points could not be read. */
  check(source: string, moves: readonly JobPointMove[]): Promise<JobSwitchCheck | null> {
    const owner = this.page.owner();
    if (owner === null) return Promise.resolve(null);
    const seq = ++this.asked;
    return new Promise((resolve) => {
      this.checks.set(seq, resolve);
      this.page.send({ type: 'checkJobSwitch', seq, owner, source, moves });
    });
  }

  /** Moves the points and keeps `jobs` in the drawing, as one command named `name`. */
  switch(name: string, source: string, moves: readonly JobPointMove[], handMoved: boolean, jobs: KeptJobs): Promise<JobSwitched> {
    const owner = this.page.owner();
    const seq = ++this.asked;
    if (owner === null) return Promise.resolve({ type: 'jobSwitched', seq, refused: 'failed', moved: 0 });
    return new Promise((resolve) => {
      this.switches.set(seq, resolve);
      this.page.send({ type: 'switchJob', seq, owner, name, source, moves, handMoved, jobs });
    });
  }
}
