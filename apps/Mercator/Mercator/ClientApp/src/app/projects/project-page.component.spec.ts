import { HttpClient } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { SparkLanguageService, SparkLiveService, SparkService } from '@mintplayer/ng-spark/services';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingUploadService, type UploadOutcome } from '../import/drawing-upload.service';
import { CodeLibraryImportService } from '../codes/code-library-import.service';
import { NewProjectService } from './new-project.service';
import ProjectPageComponent from './project-page.component';
import type { ProjectMember, ProjectNews, ProjectOverview } from './project-page';

// The project page (docs/mercator_multi_board_PRD.md D26, D29, D31): it follows the project, and "New" makes a document, adds it and opens it.

const member = (key: string, kind: string, over: Partial<ProjectMember> = {}): ProjectMember => ({ type: 'drawing', kind, id: `drawings/${key}`, key, name: key, modified: null, available: true, ...over });
const stated = (...implementations: number[]) => ({
  boards: implementations.map((implementation, at) => ({ id: at + 1, name: `B${at + 1}`, implementation, implementationName: `I${implementation}`, width: 100, height: 80, parts: 12, unplaced: 2, frozen: false, waiting: 0 })),
  connections: [],
});

describe('ProjectPageComponent', () => {
  let overview: ProjectOverview;
  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  let channels: { kind: string; key: string; events: Subject<LiveChannelEvent<ProjectNews>> }[];
  let uploads: { makeEnclosure: ReturnType<typeof vi.fn>; discard: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<unknown>;
  let page: HTMLElement;

  const settle = async (): Promise<void> => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const open = async (): Promise<ProjectPageComponent> => {
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/projects/projects%2Fp?lang=nl', ProjectPageComponent);
    fixture = harness.fixture;
    await settle();
    page = harness.routeNativeElement!;
    return component;
  };
  /** The menu's choice: the menu itself stands in an overlay. */
  const pick = async (component: ProjectPageComponent, what: string): Promise<void> => {
    (component as unknown as { pickNew(value: unknown): void }).pickNew(what);
    await settle();
  };
  const url = (): string => TestBed.inject(Router).url;
  const readings = (): number => http.get.mock.calls.length;

  beforeEach(() => {
    overview = { id: 'projects/p', key: 'p', name: 'Job', description: null, members: [member('amp', 'pcbDesign', { design: stated(2) }), member('plan', 'drawing')], links: [], places: [], origin: null };
    http = {
      get: vi.fn(() => of(overview)),
      post: vi.fn((path: string) => of(path.endsWith('/members') ? { members: 3 } : { key: 'made', id: 'drawings/made' })),
      delete: vi.fn(() => of(null)),
    };
    channels = [];
    uploads = { makeEnclosure: vi.fn(async () => ({ key: 'case' })), discard: vi.fn(async () => undefined) };
    // jsdom has no layout, and no observer of it.
    vi.stubGlobal('ResizeObserver', class {
      observe(): void {}
      disconnect(): void {}
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'projects/:id', component: ProjectPageComponent },
          { path: '**', children: [] },
        ]),
        { provide: HttpClient, useValue: http },
        { provide: SparkService, useValue: {} },
        { provide: DrawingUploadService, useValue: uploads },
        { provide: SparkLanguageService, useValue: { t: (key: string) => (key === 'app.enclosureName' ? '{0} enclosure' : key), language: () => 'en', resolve: () => '' } },
        {
          provide: SparkLiveService,
          useValue: {
            watchChannel: (kind: string, key: string) => {
              const events = new Subject<LiveChannelEvent<ProjectNews>>();
              channels.push({ kind, key, events });
              return events;
            },
          },
        },
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows a design with its boards, and each opens the editor on it in the page\'s language', async () => {
    await open();
    const links = [...page.querySelectorAll('[data-project-map] [data-project-open]')].map((one) => [one.textContent!.trim(), one.getAttribute('href')]);
    expect(links).toEqual([
      ['amp', '/d/drawings%2Famp?lang=nl&view=sheet'],
      ['B1', '/d/drawings%2Famp?lang=nl&view=board-1'],
    ]);
    expect(page.querySelector('[data-project-board-unplaced]')).not.toBeNull();
    expect([...page.querySelectorAll('[data-project-member]')].map((one) => one.getAttribute('data-project-member'))).toEqual(['plan']);
  });

  it('shows the project in 3D when the address says so, and the overview again at the other button', async () => {
    await open();
    expect(page.querySelector('[data-project-3d]')).toBeNull();
    page.querySelector<HTMLElement>('[data-project-view="3d"]')!.click();
    await settle();
    expect(url()).toBe('/projects/projects%2Fp?lang=nl&view=3d');
    expect([page.querySelector('[data-project-3d]') !== null, page.querySelector('[data-project-map]')]).toEqual([true, null]);
    page.querySelector<HTMLElement>('[data-project-view="map"]')!.click();
    await settle();
    expect(url()).toBe('/projects/projects%2Fp?lang=nl');
    expect(page.querySelector('[data-project-map]')).not.toBeNull();
  });

  it('adds a point cloud that was opened, and shows it in 3D', async () => {
    overview = { ...overview, members: [member('photo', 'pcbSymbol')] };
    const component = await open();
    expect([page.querySelector('[data-project-view]'), page.querySelector('[data-project-open-cloud]') !== null]).toEqual([null, true]);
    overview = { ...overview, members: [...overview.members, member('site', 'pointCloud', { type: 'pointCloud', id: 'pointclouds/site' })] };
    await (component as unknown as { cloudOpened(cloud: { id: string }): Promise<void> }).cloudOpened({ id: 'pointclouds/site' });
    await settle();
    expect(http.post).toHaveBeenCalledWith('/api/mercator/projects/p/members', { add: [{ type: 'pointCloud', id: 'pointclouds/site' }] });
    expect(url()).toBe('/projects/projects%2Fp?lang=nl&view=3d');
    expect([page.querySelector('[data-project-3d]') !== null, page.querySelector('[data-project-group="pointCloud"]') !== null]).toEqual([true, true]);
  });

  it('reads the project again at its news, not more than once a second, and follows it anew when its documents are others', async () => {
    await open();
    expect(channels.map(({ kind, key, events }) => [kind, key, events.observed])).toEqual([['project', 'p', true]]);
    const before = readings();
    vi.useFakeTimers();
    channels[0].events.next({ type: 'open' });
    expect(readings()).toBe(before);
    channels[0].events.next({ type: 'message', message: { type: 'state' } });
    for (let n = 0; n < 5; n++) channels[0].events.next({ type: 'message', message: { type: 'changed', id: 'drawings/amp' } });
    expect(readings()).toBe(before + 1);
    overview = { ...overview, members: [...overview.members, member('lid', 'drawing')] };
    await vi.advanceTimersByTimeAsync(1000);
    expect(readings()).toBe(before + 2);
    // What it read is drawn on this clock too: a page that still has to draw when the real one takes over never does.
    await vi.advanceTimersByTimeAsync(100);
    vi.useRealTimers();
    await settle();
    expect(channels.map(({ events }) => events.observed)).toEqual([false, true]);
  });

  it('asks which design a new enclosure is for when there are several ways, and opens it', async () => {
    overview = { ...overview, members: [member('amp', 'pcbDesign', { design: stated(2, 9) })] };
    const component = await open();
    await pick(component, 'enclosure');
    expect(uploads.makeEnclosure).not.toHaveBeenCalled();
    await (component as unknown as { makeFor(what: string, at: number): Promise<void> }).makeFor('enclosure', 1);
    await settle();
    expect(uploads.makeEnclosure).toHaveBeenCalledWith('amp: I9 enclosure', { id: 'drawings/amp', boards: [2] });
    expect(url()).toBe('/d/drawings%2Fcase?lang=nl');
  });

  it('opens a design with the form of a new board: the editor makes it', async () => {
    await pick(await open(), 'board');
    expect(http.post).not.toHaveBeenCalled();
    expect(url()).toBe('/d/drawings%2Famp?lang=nl&view=new-board-2');
  });

  it('makes a drawing in the project and opens it; one that does not get into the project is deleted again', async () => {
    const component = await open();
    http.post.mockImplementation((path: string) => (path.endsWith('/members') ? throwError(() => new Error('The project is full.')) : of({ key: 'made', id: 'drawings/made' })));
    await pick(component, 'drawing');
    expect(uploads.discard).toHaveBeenCalledWith('made');
    expect(page.querySelector('[data-project-error]')!.textContent).toContain('The project is full.');
    expect(url()).toContain('/projects/');

    http.post.mockImplementation((path: string) => of(path.endsWith('/members') ? { members: 3 } : { key: 'made', id: 'drawings/made' }));
    await pick(component, 'drawing');
    expect(http.post).toHaveBeenLastCalledWith('/api/mercator/projects/p/members', { add: [{ type: 'drawing', id: 'drawings/made' }] });
    expect(url()).toBe('/d/drawings%2Fmade?lang=nl');
  });
});

describe('NewProjectService', () => {
  const types = [{ id: 't-project', name: 'Project', attributes: [{ id: 'a', name: 'Name', dataType: 'string', isRequired: true, isReadOnly: false, order: 1, rules: [] }] }];
  const setup = (makeEnclosure: () => Promise<{ key: string }>) => {
    const calls: string[] = [];
    const said = <T>(what: string, answer: T) => vi.fn(async (): Promise<T> => (calls.push(what), answer));
    const library = { id: 'codelibraries/c', name: 'Office', starter: false };
    const uploads = { upload: vi.fn(async (): Promise<UploadOutcome> => (calls.push('drawing'), { keys: ['s'], folderId: null, notes: [], codes: library as never })), makeNewDesign: said('design', { key: 'amp', name: 'Amp', boards: [1, 4, 6] }), makeEnclosure: vi.fn(makeEnclosure), discard: said('discard', undefined) };
    const codeFiles = { import: vi.fn(async () => (calls.push('codes'), { id: library.id, library, isNew: true })) };
    const spark = { getEntityTypes: async () => types, create: said('project', { id: 'projects/p' }), get: async () => ({ etag: 'e2' }), delete: said('delete', undefined) };
    const http = { post: vi.fn(() => (calls.push('member'), of({ members: 1 }))) };
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: SparkService, useValue: spark },
        { provide: DrawingUploadService, useValue: uploads },
        { provide: CodeLibraryImportService, useValue: codeFiles },
        { provide: SparkLanguageService, useValue: { t: () => '{0} enclosure' } },
      ],
    });
    return { service: TestBed.inject(NewProjectService), calls, uploads, spark, http, codeFiles, library };
  };

  it('makes the project, its design with the boards, and the enclosure that shows them', async () => {
    const { service, uploads, http } = setup(async () => ({ key: 'case' }));
    expect(await service.make({ name: 'Amp', boards: 3, enclosure: true })).toBe('projects/p');
    expect(uploads.makeNewDesign).toHaveBeenCalledWith('Amp', 3);
    expect(http.post).toHaveBeenCalledWith('/api/mercator/projects/p/members', { add: [{ type: 'drawing', id: 'drawings/amp' }] });
    expect(uploads.makeEnclosure).toHaveBeenCalledWith('Amp enclosure', { id: 'drawings/amp', boards: [1, 4, 6] });
    expect(uploads.discard).not.toHaveBeenCalled();
  });

  // docs/mercator_field_data_PRD.md §5, phase 1.
  describe('of a survey', () => {
    const [survey, codeFile] = [new File(['x'], 'Street 1.job'), new File(['x'], 'Office.fxl')];
    const none = () => Promise.reject(new Error('unused'));

    it('has the drawing in it, and the code library it was drawn with', async () => {
      const { service, calls, uploads, http, library } = setup(none);
      // The drawing, for the photographs of the job's folder (field notes PRD D50); the upload named no source here.
      expect(await service.makeOfSurvey({ name: 'Street 1', survey, codeFiles: [codeFile] })).toEqual({ id: 'projects/p', key: 'p', notes: [], survey: null, source: null, drawing: 's' });
      expect(calls).toEqual(['codes', 'drawing', 'project', 'member']);
      // The scans go into the project's cloud, so the upload says nothing of them (docs/mercator_field_scans_PRD.md D28).
      expect(uploads.upload).toHaveBeenCalledWith(survey, null, expect.objectContaining({ libraries: [library], withScans: true }));
      expect(http.post).toHaveBeenCalledWith('/api/mercator/projects/p/members', { add: [{ type: 'drawing', id: 'drawings/s' }, { type: 'codeLibrary', id: 'codelibraries/c' }] });
    });

    it('leaves out a library of the system, and passes on what there is to know', async () => {
      const { service, uploads, http } = setup(none);
      uploads.upload.mockResolvedValue({ keys: ['s'], folderId: null, notes: ['3 points'], codes: { starter: true } as never });
      expect((await service.makeOfSurvey({ name: 'Street 1', survey, codeFiles: [] })).notes).toEqual(['3 points']);
      expect(http.post).toHaveBeenCalledWith('/api/mercator/projects/p/members', { add: [{ type: 'drawing', id: 'drawings/s' }] });
    });

    it('is not made of a survey that cannot be read, and takes the drawing back when the project fails', async () => {
      const { service, calls, uploads, spark } = setup(none);
      uploads.upload.mockRejectedValueOnce(new Error('No points.'));
      await expect(service.makeOfSurvey({ name: 'Street 1', survey, codeFiles: [] })).rejects.toThrow('No points.');
      expect(calls).toEqual([]);
      spark.create.mockRejectedValueOnce(new Error('You have 50 projects.'));
      await expect(service.makeOfSurvey({ name: 'Street 1', survey, codeFiles: [] })).rejects.toThrow('You have 50 projects.');
      expect(calls).toEqual(['drawing', 'discard']);
    });
  });

  it('leaves nothing behind when a step fails', async () => {
    const { service, calls, uploads, spark } = setup(() => Promise.reject(new Error('You have 100 drawings.')));
    await expect(service.make({ name: 'Amp', boards: 1, enclosure: true })).rejects.toThrow('You have 100 drawings.');
    expect(calls).toEqual(['project', 'design', 'member', 'discard', 'delete']);
    expect(uploads.discard).toHaveBeenCalledWith('amp');
    expect(spark.delete).toHaveBeenCalledWith('t-project', 'projects/p', 'e2');
  });
});
