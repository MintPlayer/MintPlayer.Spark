import { TestBed } from '@angular/core/testing';
import { SparkProgress } from './spark-progress';
import { SparkFileTask, SparkFileTaskCancelled, SparkFileTaskDialogService } from './spark-file-task-dialog';

/** A run the test settles by hand, recording the signal it was given. */
function deferredRun<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const seen: { file?: File; signal?: AbortSignal } = {};
  const run: SparkFileTask<T>['run'] = (file, context) => {
    seen.file = file;
    seen.signal = context.signal;
    context.progress(new SparkProgress([{ key: 'read', label: 'Reading' }]));
    return new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  };
  return { run, seen, resolve: (v: T) => resolve(v), reject: (e: unknown) => reject(e) };
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve));

describe('SparkFileTaskDialogService (docs/mercator_PRD.md §5.26)', () => {
  let dialog: SparkFileTaskDialogService;
  const file = new File(['x'], 'plan.dxf');

  beforeEach(() => {
    TestBed.configureTestingModule({});
    dialog = TestBed.inject(SparkFileTaskDialogService);
    // The modal itself is ng-bootstrap's; these tests drive the dialog's state.
    vi.spyOn(dialog as unknown as { mount(): void }, 'mount').mockImplementation(() => undefined);
  });

  it('runs the task on the chosen file, shows its progress, and answers its value', async () => {
    const task = deferredRun<string>();
    const answer = dialog.open({ title: 'Upload', run: task.run });
    expect(dialog.task()?.title).toBe('Upload');

    void dialog.start(file);
    expect(task.seen.file).toBe(file);
    expect(dialog.running()).toBe(true);
    expect(dialog.progress()?.phases().map(p => p.key)).toEqual(['read']);

    task.resolve('drawing-1');
    await expect(answer).resolves.toBe('drawing-1');
    expect(dialog.task()).toBeNull();
    expect(dialog.progress()).toBeNull();
  });

  it('keeps the dialog open with the error when the task fails, for another file', async () => {
    const first = deferredRun<string>();
    let settled = false;
    const answer = dialog.open({ title: 'Upload', run: (f, c) => first.run(f, c) });
    void answer.then(() => (settled = true), () => (settled = true));

    void dialog.start(file);
    first.reject(new Error('Not a DWG or DXF file.'));
    await flush();
    expect(settled).toBe(false);
    expect(dialog.error()).toBe('Not a DWG or DXF file.');
    expect(dialog.running()).toBe(false);
    expect(dialog.progress()).toBeNull();
  });

  it('answers a cancel before a file is chosen at once', async () => {
    const answer = dialog.open({ title: 'Upload', run: deferredRun<string>().run });
    dialog.cancel();
    await expect(answer).rejects.toBeInstanceOf(SparkFileTaskCancelled);
    expect(dialog.task()).toBeNull();
  });

  it('aborts a running task on cancel and answers once the task has cleaned up', async () => {
    const task = deferredRun<string>();
    let settled = false;
    const answer = dialog.open({ title: 'Upload', run: task.run });
    void answer.then(() => (settled = true), () => (settled = true));
    void dialog.start(file);

    dialog.cancel();
    expect(task.seen.signal?.aborted).toBe(true);
    expect(dialog.cancelling()).toBe(true);
    await flush();
    // The task is still removing what it made: the dialog waits for it.
    expect(settled).toBe(false);

    task.reject(new DOMException('Aborted', 'AbortError'));
    await expect(answer).rejects.toBeInstanceOf(SparkFileTaskCancelled);
    expect(dialog.task()).toBeNull();
  });

  it('answers the value of a task that finished as it was cancelled: what it made is done', async () => {
    const task = deferredRun<string>();
    const answer = dialog.open({ title: 'Upload', run: task.run });
    void dialog.start(file);
    dialog.cancel();
    task.resolve('drawing-2');
    await expect(answer).resolves.toBe('drawing-2');
  });

  it('refuses a second dialog while one is open', async () => {
    const first = dialog.open({ title: 'Upload', run: deferredRun<string>().run });
    await expect(dialog.open({ title: 'Again', run: deferredRun<string>().run })).rejects.toThrow();
    expect(dialog.task()?.title).toBe('Upload');
    dialog.cancel();
    await expect(first).rejects.toBeInstanceOf(SparkFileTaskCancelled);
  });

  it('runs no task until the consent it asks for is given, and a new task asks again (§5.28)', async () => {
    const task = deferredRun<string>();
    const answer = dialog.open({ title: 'Report', consent: 'I agree to send this file.', run: task.run });
    expect(dialog.canChoose()).toBe(false);

    await dialog.start(file);
    expect(task.seen.file).toBeUndefined();
    expect(dialog.running()).toBe(false);

    dialog.consented.set(true);
    expect(dialog.canChoose()).toBe(true);
    void dialog.start(file);
    expect(task.seen.file).toBe(file);
    task.resolve('report-1');
    await expect(answer).resolves.toBe('report-1');

    const again = dialog.open({ title: 'Report', consent: 'I agree to send this file.', run: deferredRun<string>().run });
    expect(dialog.consented()).toBe(false);
    expect(dialog.canChoose()).toBe(false);
    dialog.cancel();
    await expect(again).rejects.toBeInstanceOf(SparkFileTaskCancelled);
  });

  it('gives the task the note, trimmed, only when the task has a note box (§5.28)', async () => {
    let note: string | undefined;
    const answer = dialog.open({
      title: 'Report',
      note: { label: 'What looks wrong?' },
      run: async (_file, context) => (note = context.note),
    });
    dialog.note.set('  The hatches are missing.  ');
    await dialog.start(file);
    await expect(answer).resolves.toBe('The hatches are missing.');
    expect(note).toBe('The hatches are missing.');

    const without = dialog.open({ title: 'Upload', run: async (_file, context) => context.note });
    dialog.note.set('left over');
    await dialog.start(file);
    await expect(without).resolves.toBe('');
  });
});
