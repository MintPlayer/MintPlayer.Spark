import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ImageSetupConflict, ImageSetupService } from './image-setup.service';
import type { ImageSetup } from './image-setup';

const SETUP: ImageSetup = {
  zones: [{ id: 'z1', name: 'Logo', centre: { x: 1, y: 2 }, width: 10, height: 10, angle: 0 }],
  cameras: [],
  sections: [],
  views: [],
  exports: [{ id: 'e1', name: 'app', format: 'ico', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }] }],
};

const DRAWING = { kind: 'drawing', key: 'abc' } as const;

describe('ImageSetupService', () => {
  let service: ImageSetupService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ImageSetupService);
    http = TestBed.inject(HttpTestingController);
  });

  it('reads the setup of a drawing', async () => {
    const result = service.get(DRAWING);
    const request = http.expectOne('/api/mercator/drawings/abc/image-setup');
    expect(request.request.method).toBe('GET');
    request.flush({ ...SETUP, revision: 4 });
    expect(await result).toEqual({ setup: SETUP, revision: 4 });
  });

  it('reads the setup of a project from the project', async () => {
    const result = service.get({ kind: 'project', key: 'p1' });
    http.expectOne('/api/mercator/projects/p1/image-setup').flush(SETUP);
    expect(await result).toEqual({ setup: SETUP, revision: 0 });
  });

  it('takes a missing list as empty', async () => {
    const result = service.get(DRAWING);
    http.expectOne('/api/mercator/drawings/abc/image-setup').flush({});
    expect(await result).toEqual({ setup: { zones: [], sections: [], views: [], cameras: [], exports: [] }, revision: 0 });
  });

  it('saves both lists whole', async () => {
    const result = service.put(DRAWING, SETUP, 4);
    const request = http.expectOne('/api/mercator/drawings/abc/image-setup');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ ...SETUP, revision: 4 });
    request.flush({ ...SETUP, revision: 5 });
    expect(await result).toEqual({ setup: SETUP, revision: 5 });
  });

  it('says what is stored when another tab saved first', async () => {
    const result = service.put(DRAWING, SETUP, 4).catch((error: unknown) => error);
    http.expectOne('/api/mercator/drawings/abc/image-setup').flush({ ...SETUP, zones: [], revision: 5 }, { status: 409, statusText: 'Conflict' });
    const error = await result;
    expect(error).toBeInstanceOf(ImageSetupConflict);
    expect((error as ImageSetupConflict).stored).toEqual({ setup: { ...SETUP, zones: [] }, revision: 5 });
  });

  it('sends nothing that breaks a rule', async () => {
    const bad: ImageSetup = { zones: SETUP.zones, sections: [], views: [], cameras: [], exports: [{ ...SETUP.exports[0], rows: [{ width: 512, height: 512, source: { kind: 'zone', id: 'z1' } }] }] };
    await expect(service.put(DRAWING, bad, 0)).rejects.toThrow(/at most 256/);
    http.expectNone('/api/mercator/drawings/abc/image-setup');
  });
});
