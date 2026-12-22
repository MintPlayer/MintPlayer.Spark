import { TestBed } from '@angular/core/testing';
import type { FileUpload } from '@mintplayer/ng-bootstrap/file-upload';
import { provideSpark } from '@mintplayer/ng-spark';
import { resolveAttributeRenderer, SPARK_ATTRIBUTE_RENDERERS, withAttributeRenderers } from '@mintplayer/ng-spark/renderers';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { sparkLocalFileRenderers } from './provide-spark-files';
import { listedBy, localFilesOf, localValueOf, sameLocalFiles, uploadsOf } from './spark-local-files';
import { SparkLocalFilesComponent } from './spark-local-files.component';

// `spark-local-files` (#928): files and folders that stay in the browser, for a type that lives there.

const file = (name: string, text = 'x') => new File([text], name);
const upload = (path: string, index = 0): FileUpload => ({ file: file(path.slice(path.lastIndexOf('/') + 1)), path, progress: 0, index });

describe('local files', () => {
  it('lists every file without `listed`, and with it a file on its own and a folder\'s files of a listed extension', () => {
    expect(listedBy(undefined)).toBeNull();
    expect(listedBy([])).toBeNull();
    const listed = listedBy(['job', '.RWCX'])!;
    expect(['street.job', 'notes.txt', 'p/street.JOB', 'p/street Files/SdeDatabase.rwi/s.rwcx'].map(path => listed(upload(path)))).toEqual([true, true, true, true]);
    expect(['p/street Files/photo.jpg', 'p/a.job/readme', 'p/street Files/SdeDatabase.rwi/s.db1', 'p/noextension'].map(path => listed(upload(path)))).toEqual([false, false, false, false]);
  });

  it('holds a list of files and paths, null for none, and compares them by file and path', () => {
    const a = { file: file('a.job'), path: 'p/a.job' };
    const b = { file: file('b.rwcx'), path: 'p/b.rwcx' };
    expect(localFilesOf([a, null, { path: 'x' }, { file: 'no', path: 'y' }, b])).toEqual([a, b]);
    expect(localFilesOf('p/a.job')).toEqual([]);
    expect(localValueOf([])).toBeNull();
    const uploads = uploadsOf([a, b]);
    expect(uploads.map(({ path, index, progress }) => [path, index, progress])).toEqual([['p/a.job', 0, 1], ['p/b.rwcx', 1, 1]]);
    expect(localValueOf(uploads)).toEqual([a, b]);
    expect(sameLocalFiles([a, b], [{ ...a }, { ...b }])).toBe(true);
    expect(sameLocalFiles([a, b], [b, a])).toBe(false);
    expect(sameLocalFiles([a], [{ file: file('a.job'), path: 'p/a.job' }])).toBe(false);
    expect(sameLocalFiles(null, [])).toBe(true);
  });

  it('is found by its name, and only where it is provided', () => {
    TestBed.configureTestingModule({ providers: [provideSpark(withAttributeRenderers(sparkLocalFileRenderers))] });
    const renderers = TestBed.inject(SPARK_ATTRIBUTE_RENDERERS);
    expect(resolveAttributeRenderer(renderers, { renderer: 'spark-local-files', dataType: 'string' }, 'editComponent')?.editComponent).toBe(SparkLocalFilesComponent);
    // Never the default of a data type: only an attribute that names it gets it.
    expect(resolveAttributeRenderer(renderers, { dataType: 'string' }, 'editComponent')).toBeNull();
  });
});

describe('SparkLocalFilesComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { t: (key: string) => `${key} {0} {1}` } }] });
  });

  function render(options: Record<string, unknown> | undefined, value: unknown = null) {
    const fixture = TestBed.createComponent(SparkLocalFilesComponent);
    const changes: unknown[] = [];
    fixture.componentRef.setInput('options', options);
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('valueChange', (changed: unknown) => changes.push(changed));
    fixture.detectChanges();
    return { fixture, changes, el: fixture.nativeElement as HTMLElement, cmp: fixture.componentInstance as any };
  }

  it('offers a folder only with `folders`: a second chooser', () => {
    expect(render({ folders: true }).el.querySelectorAll('input[type="file"]')).toHaveLength(2);
    expect(render(undefined).el.querySelectorAll('input[type="file"]')).toHaveLength(1);
  });

  it('writes every file of a gesture, listed or not, lists only the listed ones and counts the rest', () => {
    const { fixture, changes, el, cmp } = render({ folders: true, listed: ['job', 'rwcx'] });
    const added = [upload('p/street.job', 0), upload('p/street Files/SdeDatabase.rwi/s1.rwcx', 1), upload('p/street Files/photo.jpg', 2), upload('p/street Files/street.sdb', 3)];
    cmp.onAdded(added);
    fixture.detectChanges();
    expect(changes).toHaveLength(1);
    expect((changes[0] as { path: string }[]).map(({ path }) => path)).toEqual(added.map(({ path }) => path));
    expect([...el.querySelectorAll('[data-file]')].map(row => row.getAttribute('data-file'))).toEqual(['p/street.job', 'p/street Files/SdeDatabase.rwi/s1.rwcx']);
    expect(el.querySelector('.spark-local-files-kept')?.textContent).toContain('files.notListed 2');

    // A second gesture adds, and the two-way list may have taken it already.
    const more = upload('notes.txt', 4);
    cmp.uploads.update((current: FileUpload[]) => [...current, more]);
    cmp.onAdded([more]);
    expect((changes[1] as { path: string }[]).map(({ path }) => path)).toEqual([...added, more].map(({ path }) => path));
  });

  it('takes a row away, then all, which leaves no value', () => {
    const { fixture, changes, el, cmp } = render(undefined);
    cmp.onAdded([upload('a.job', 0), upload('b.job', 1)]);
    fixture.detectChanges();
    (el.querySelector('[data-file="a.job"] .spark-local-file-remove') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect((changes.at(-1) as { path: string }[]).map(({ path }) => path)).toEqual(['b.job']);
    (el.querySelector('.spark-local-files-clear') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(changes.at(-1)).toBeNull();
    expect(el.querySelector('.spark-local-files-clear')).toBeNull();
  });

  it('names what a folder held that could not be read, five at most', () => {
    const { fixture, el, cmp } = render({ folders: true });
    cmp.unreadable.set(['p/1', 'p/2', 'p/3', 'p/4', 'p/5', 'p/6', 'p/7']);
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent?.trim()).toBe('files.unreadable p/1, p/2, p/3, p/4, p/5 (+2) {1}');
  });

  it('shows a value given from outside, and keeps its own value when it comes back', () => {
    const files = [{ file: file('a.job'), path: 'p/a.job' }];
    const { fixture, changes, el, cmp } = render(undefined, files);
    expect([...el.querySelectorAll('[data-file]')].map(row => row.getAttribute('data-file'))).toEqual(['p/a.job']);
    cmp.onAdded([upload('b.job', 1)]);
    fixture.componentRef.setInput('value', changes.at(-1));
    fixture.detectChanges();
    expect(cmp.uploads().map(({ path }: FileUpload) => path)).toEqual(['p/a.job', 'b.job']);
    fixture.componentRef.setInput('value', null);
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-file]')).toHaveLength(0);
  });

  it('announces a folder by its name and its count, and an empty one', () => {
    const { cmp } = render({ folders: true });
    expect(cmp.addedFolder('street', 12)).toBe('files.addedFolder 12 street');
    expect(cmp.addedFolder('street', 0)).toBe('files.emptyFolder street {1}');
    expect(cmp.addedMany(3)).toBe('files.addedMany 3 {1}');
    expect(cmp.addedOne('a.job')).toBe('files.addedOne a.job {1}');
  });
});
