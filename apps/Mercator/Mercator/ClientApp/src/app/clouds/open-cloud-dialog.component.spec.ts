import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CloudFileError } from '@mintplayer/mercator-cloud';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCloudWorker, seenOf } from './cloud-test-kit';
import type { CloudResponse, SeenCloud } from './cloud.protocol';
import { cloudNameOf, OpenCloudDialogComponent } from './open-cloud-dialog.component';
import { CloudFiles, CloudRoomError, PointCloudsService } from './point-clouds.service';

// Opening the files of a point cloud (docs/mercator_point_clouds_PRD.md D1, D2, D8, D9).

const TEXTS: Readonly<Record<string, string>> = { 'app.cloudFound': '{0} files, {1} points', 'app.cloudNoRoom': '{0} of {1}', 'app.cloudOtherFiles': 'not of {0}', 'app.cloudRefusedMore': '{0} more' };

describe('cloudNameOf', () => {
  it('is the file\'s name, or what the names of several begin with', () => {
    expect([cloudNameOf(['Station.e57']), cloudNameOf(['Field 1.0.copc.laz'])]).toEqual(['Station', 'Field 1.0']);
    expect(cloudNameOf(['Street 38 Scan 1.las', 'Street 38 Scan 12.las', 'Street 38 Scan 2.las'])).toBe('Street 38 Scan');
    expect(cloudNameOf(['north.las', 'south.las'])).toBe('north');
    expect(cloudNameOf([])).toBe('');
  });
});

describe('OpenCloudDialogComponent', () => {
  let fixture: ComponentFixture<OpenCloudDialogComponent>;
  let seen: SeenCloud;
  let workers: FakeCloudWorker[];
  let create: ReturnType<typeof vi.fn>;
  let restore: ReturnType<typeof vi.fn>;
  let opened: unknown[];
  let restored: number;

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  /** The window renders at the end of the page. */
  const find = <T extends HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-open-cloud${mark === '' ? '' : `-${mark}`}]`);
  const text = (mark: string): string | null => find(mark)?.textContent?.trim() ?? null;
  const choose = async (...names: string[]): Promise<void> => {
    const field = find<HTMLInputElement>('files')!;
    Object.defineProperty(field, 'files', { value: names.map((name) => new File(['x'], name)), configurable: true });
    field.dispatchEvent(new Event('change'));
    await settle();
  };
  const press = async (mark: string): Promise<void> => {
    find(mark)!.click();
    await settle();
  };

  beforeEach(async () => {
    seen = seenOf({ files: [{ name: 'Scan 1.las', points: 60, parts: 1 }, { name: 'Scan 2.las', points: null, parts: 1 }], points: 12_345_678 });
    workers = [];
    [create, restore, opened, restored] = [vi.fn(async () => ({ id: 'pointclouds/1', key: '1' })), vi.fn(async () => undefined), [], 0];
    const files = (): CloudFiles =>
      new CloudFiles(() => {
        const worker = new FakeCloudWorker((): readonly CloudResponse[] => [{ type: 'seen', cloud: seen }]);
        workers.push(worker);
        return worker;
      });
    TestBed.configureTestingModule({
      providers: [
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => TEXTS[key] ?? key } },
        { provide: PointCloudsService, useValue: { possible: true, files, create, restore } },
      ],
    });
    fixture = TestBed.createComponent(OpenCloudDialogComponent);
    fixture.componentInstance.opened.subscribe((one) => opened.push(one));
    fixture.componentInstance.restored.subscribe(() => restored++);
    fixture.componentRef.setInput('open', true);
    await settle();
  });
  afterEach(() => fixture.destroy());

  it('says what is in the files, fills in what is known, and opens them', async () => {
    expect([find<HTMLButtonElement>('start')!.disabled, find('')!.getAttribute('data-open-cloud-step')]).toEqual([true, 'choose']);
    seen = { ...seen, refused: Array.from({ length: 7 }, (_, i) => ({ name: `photo ${i}.jpg`, problem: 'kind' as const })) };
    await choose('Scan 1.las', 'Scan 2.las', 'photo 0.jpg');
    expect(text('found')).toBe('2 files, 12.3M points');
    expect([...find('refused')!.querySelectorAll('li')].map((one) => one.textContent)).toEqual([...[0, 1, 2, 3, 4].map((i) => `photo ${i}.jpg: app.cloudProblemKind`), '2 more']);
    expect([find<HTMLInputElement>('name')!.value, text('system-from')]).toEqual(['Scan', 'app.cloudSystemFile']);

    const name = find<HTMLInputElement>('name')!;
    name.value = ' Town hall ';
    name.dispatchEvent(new Event('input'));
    await settle();
    await press('start');
    expect(create.mock.calls[0].slice(1, 3)).toEqual([seen, { name: 'Town hall', crs: 'EPSG:31370', unit: 1 }]);
    expect([opened, fixture.componentInstance.open()]).toEqual([[{ id: 'pointclouds/1', key: '1' }], false]);
    // What had the files open is stopped.
    expect(workers.map(({ stopped }) => stopped)).toEqual([true]);
  });

  it('stays open while it works, says how far it is, and stops at Cancel', async () => {
    let progress = (_part: number): void => undefined;
    create.mockImplementation((files: CloudFiles, _seen: unknown, _cloud: unknown, tell: (part: number) => void) => {
      progress = tell;
      return files.make('f00d', tell);
    });
    await choose('Scan 1.las');
    seen = seenOf();
    await press('start');
    progress(0.42);
    await settle();
    expect([find('')!.getAttribute('data-open-cloud-step'), find('')!.textContent!.includes('42 %'), find('files')]).toEqual(['making', true, null]);
    await press('cancel');
    expect([workers[0].stopped, opened, fixture.componentInstance.open()]).toEqual([true, [], false]);
  });

  it('says why it can\'t, and lets the user choose again', async () => {
    create.mockRejectedValueOnce(new CloudRoomError(28e9, 1.5e9));
    await choose('Scan 1.las');
    await press('start');
    expect([text('error'), find('')!.getAttribute('data-open-cloud-step')]).toEqual(['28 of 1.5', 'choose']);
    create.mockRejectedValueOnce(new CloudFileError('full', 'The storage is full.'));
    await choose('Scan 1.las');
    expect(find('error')).toBeNull();
    await press('start');
    expect(text('error')).toBe('app.cloudProblemFull');
    seen = seenOf({ files: [], fingerprint: '', points: 0, refused: [{ name: 'a.jpg', problem: 'kind' }] });
    await choose('a.jpg');
    expect([text('error'), find<HTMLButtonElement>('start')!.disabled, find('name')]).toEqual(['app.cloudNoFiles', true, null]);
  });

  it('takes only the same files for a cloud that is known already, and asks nothing more', async () => {
    fixture.componentRef.setInput('known', { name: 'Site', fingerprint: 'other' });
    await choose('Scan 1.las');
    expect([text('error'), restore.mock.calls.length, find('name')]).toEqual(['not of Site', 0, null]);
    fixture.componentRef.setInput('known', { name: 'Site', fingerprint: 'f00d' });
    await choose('Scan 1.las');
    expect([restore.mock.calls.length, create.mock.calls.length, restored, fixture.componentInstance.open()]).toEqual([1, 0, 1, false]);
  });
});
