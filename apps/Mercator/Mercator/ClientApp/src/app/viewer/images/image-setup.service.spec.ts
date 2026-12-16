import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ImageSetupService } from './image-setup.service';
import type { ImageSetup } from './image-setup';

const SETUP: ImageSetup = {
  zones: [{ id: 'z1', name: 'Logo', centre: { x: 1, y: 2 }, width: 10, height: 10, angle: 0 }],
  exports: [{ id: 'e1', name: 'app', format: 'ico', rows: [{ size: 16, zone: 'z1', imageFormat: 'bmp' }] }],
};

describe('ImageSetupService', () => {
  let service: ImageSetupService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ImageSetupService);
    http = TestBed.inject(HttpTestingController);
  });

  it('reads the setup of a drawing', async () => {
    const result = service.get('abc');
    const request = http.expectOne('/api/mercator/drawings/abc/image-setup');
    expect(request.request.method).toBe('GET');
    request.flush(SETUP);
    expect(await result).toEqual(SETUP);
  });

  it('takes a missing list as empty', async () => {
    const result = service.get('abc');
    http.expectOne('/api/mercator/drawings/abc/image-setup').flush({});
    expect(await result).toEqual({ zones: [], exports: [] });
  });

  it('saves both lists whole', async () => {
    const result = service.put('abc', SETUP);
    const request = http.expectOne('/api/mercator/drawings/abc/image-setup');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(SETUP);
    request.flush(SETUP);
    expect(await result).toEqual(SETUP);
  });

  it('sends nothing that breaks a rule', async () => {
    const bad: ImageSetup = { zones: SETUP.zones, exports: [{ ...SETUP.exports[0], rows: [{ size: 512, zone: 'z1' }] }] };
    await expect(service.put('abc', bad)).rejects.toThrow(/at most 256/);
    http.expectNone('/api/mercator/drawings/abc/image-setup');
  });
});
