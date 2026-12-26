import { APP_BASE_HREF, Location, PlatformLocation } from '@angular/common';
import { MOCK_PLATFORM_LOCATION_CONFIG, MockPlatformLocation } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { StubComponent } from '../../src/test-utils';
import { SPARK_OWN_PAGE, SparkObjectUrlService } from './spark-object-url.service';

/** The real `Location` over a mock address bar that starts on `startUrl`. */
function setup(startUrl: string) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'po/song/:id/:slug', component: StubComponent },
        { path: 'po/song/:id', component: StubComponent },
        { path: 'po/drawing/:id', component: StubComponent },
        { path: 'd/:id', component: StubComponent, data: { [SPARK_OWN_PAGE]: true } },
        { path: 'd/:id/:slug', component: StubComponent, data: { [SPARK_OWN_PAGE]: true } },
      ]),
      { provide: APP_BASE_HREF, useValue: '/' },
      { provide: MOCK_PLATFORM_LOCATION_CONFIG, useValue: { startUrl: `http://localhost${startUrl}` } },
      { provide: PlatformLocation, useClass: MockPlatformLocation },
    ],
  });
  return { service: TestBed.inject(SparkObjectUrlService), location: TestBed.inject(Location) };
}

describe('SparkObjectUrlService (#602)', () => {
  it('puts the canonical href in the address bar and keeps the query string', () => {
    const { service, location } = setup('/po/song/songs%2F1?lang=nl');

    service.apply({ href: '/po/song/songs%2F1/lift' });

    expect(location.path(true)).toBe('/po/song/songs%2F1/lift?lang=nl');
  });

  // #721: the router already handed the anchor to the scroller, but the address bar is what a visitor copies or reloads.
  it('keeps the #fragment, so a section link is still one after the rewrite (#721)', () => {
    const { service, location } = setup('/po/song/songs%2F1?lang=nl#lyrics');

    service.apply({ href: '/po/song/songs%2F1/lift' });

    expect(location.path(true)).toBe('/po/song/songs%2F1/lift?lang=nl#lyrics');
  });

  it('keeps a #fragment that comes without a query string (#721)', () => {
    const { service, location } = setup('/po/song/songs%2F1#lyrics');

    service.apply({ href: '/po/song/songs%2F1/lift' });

    expect(location.path(true)).toBe('/po/song/songs%2F1/lift#lyrics');
  });

  it('leaves the address bar alone on the canonical page', () => {
    const { service, location } = setup('/po/song/songs%2F1/lift?lang=nl#lyrics');

    service.apply({ href: '/po/song/songs%2F1/lift' });

    expect(location.path(true)).toBe('/po/song/songs%2F1/lift?lang=nl#lyrics');
  });

  // #731: the type's route opens an editor, so its address on the detail page would make a reload open the editor.
  it('leaves the detail page its own address when the route shows the app\'s own page', async () => {
    const { service, location } = setup('/');
    await TestBed.inject(Router).navigateByUrl('/po/drawing/drawings%2F1?lang=nl');

    service.apply({ href: '/d/drawings%2F1' });

    expect(location.path(true)).toBe('/po/drawing/drawings%2F1?lang=nl');
  });

  it('still completes the address on the app\'s own page', async () => {
    const { service, location } = setup('/');
    await TestBed.inject(Router).navigateByUrl('/d/drawings%2F1');

    service.apply({ href: '/d/drawings%2F1/bridge' });

    expect(location.path(true)).toBe('/d/drawings%2F1/bridge');
  });
});
