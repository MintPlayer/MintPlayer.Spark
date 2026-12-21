import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ImageSetupService } from './image-setup.service';
import type { ImageSetup } from './image-setup';

const SETUP: ImageSetup = {
  zones: [{ id: 'z1', name: 'Logo', centre: { x: 1, y: 2 }, width: 10, height: 10, angle: 0 }],
  cameras: [],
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
    request.flush(SETUP);
    expect(await result).toEqual(SETUP);
  });

  it('reads the setup of a project from the project', async () => {
    const result = service.get({ kind: 'project', key: 'p1' });
    http.expectOne('/api/mercator/projects/p1/image-setup').flush(SETUP);
    expect(await result).toEqual(SETUP);
  });

  it('takes a missing list as empty', async () => {
    const result = service.get(DRAWING);
    http.expectOne('/api/mercator/drawings/abc/image-setup').flush({});
    expect(await result).toEqual({ zones: [], cameras: [], exports: [] });
  });

  it('saves both lists whole', async () => {
    const result = service.put(DRAWING, SETUP);
    const request = http.expectOne('/api/mercator/drawings/abc/image-setup');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(SETUP);
    request.flush(SETUP);
    expect(await result).toEqual(SETUP);
  });

  it('sends nothing that breaks a rule', async () => {
    const bad: ImageSetup = { zones: SETUP.zones, cameras: [], exports: [{ ...SETUP.exports[0], rows: [{ width: 512, height: 512, source: { kind: 'zone', id: 'z1' } }] }] };
    await expect(service.put(DRAWING, bad)).rejects.toThrow(/at most 256/);
    http.expectNone('/api/mercator/drawings/abc/image-setup');
  });
});
