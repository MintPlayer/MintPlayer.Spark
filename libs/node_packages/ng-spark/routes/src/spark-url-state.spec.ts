import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CanActivateFn, provideRouter, Router, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it } from 'vitest';

import { sparkFallbackOptions, sparkForwardOptions, sparkLanguageParams, sparkRedirect, SparkUrlState } from './spark-url-state';

@Component({ selector: 'spec-page', template: '' })
class Page {}

function from(queryParams: Record<string, string | string[]>, fragment: string | null = null): SparkUrlState {
  return { queryParams, fragment };
}

/** Navigates to `url` through `routes` and gives the URL the router lands on. */
async function landOn(routes: Routes, url: string): Promise<string> {
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  return TestBed.inject(Router).url;
}

describe('sparkLanguageParams (#721 Dec13)', () => {
  it('keeps only the page language', () => {
    expect(sparkLanguageParams({ q: 'draft', lang: 'nl', tab: '2' })).toEqual({ lang: 'nl' });
  });

  it('gives nothing when the URL names no language', () => {
    expect(sparkLanguageParams({ q: 'draft' })).toEqual({});
    expect(sparkLanguageParams({})).toEqual({});
  });
});

describe('sparkForwardOptions (#721)', () => {
  it('carries the query string and the #fragment', () => {
    expect(sparkForwardOptions(from({ lang: 'nl', flag: 'unit' }, 'account-repositories')))
      .toEqual({ queryParams: { lang: 'nl', flag: 'unit' }, fragment: 'account-repositories' });
  });

  it('carries no fragment when there is none', () => {
    expect(sparkForwardOptions(from({}))).toEqual({ queryParams: {}, fragment: undefined });
  });
});

describe('sparkFallbackOptions (#721 Dec13)', () => {
  it('carries only the page language', () => {
    expect(sparkFallbackOptions(from({ lang: 'nl', flag: 'unit' }, 'account-repositories'))).toEqual({ queryParams: { lang: 'nl' } });
  });

  it('carries nothing when the URL names no language', () => {
    expect(sparkFallbackOptions(from({ flag: 'unit' }))).toEqual({ queryParams: {} });
  });
});

/** In an async guard, as a vanity URL's lookup is (CodeCoverage): the tree is built after an `await`. */
describe('in an async guard', () => {
  const lookup = () => new Promise<string>(resolve => setTimeout(() => resolve('accounts/1')));

  it('forwards with the query string and the #fragment (sparkForwardOptions)', async () => {
    const forward: CanActivateFn = async route => {
      const router = inject(Router);
      const id = await lookup();
      return router.createUrlTree(['/po', 'account', id], sparkForwardOptions(route));
    };
    expect(await landOn([
      { path: 'alias', canActivate: [forward], component: Page },
      { path: 'po/account/:id', component: Page },
    ], '/alias?lang=fr&flag=unit#account-repositories')).toBe('/po/account/accounts%2F1?lang=fr&flag=unit#account-repositories');
  });

  it('falls back with the page language only (sparkFallbackOptions)', async () => {
    const fallback: CanActivateFn = async route => {
      const router = inject(Router);
      await lookup();
      return router.createUrlTree(['/po/home/main'], sparkFallbackOptions(route));
    };
    expect(await landOn([
      { path: 'alias', canActivate: [fallback], component: Page },
      { path: 'po/home/main', component: Page },
    ], '/alias?lang=fr&flag=unit#account-repositories')).toBe('/po/home/main?lang=fr');
  });
});

describe('sparkRedirect (#721, Dec13)', () => {
  const routes: Routes = [
    { path: '', pathMatch: 'full', redirectTo: sparkRedirect('/po/home/main') },
    { path: 'search', redirectTo: sparkRedirect('/find?scope=all#results') },
    { path: 'po/home/main', component: Page },
    { path: 'find', component: Page },
  ];

  // An absolute `redirectTo` string drops both (#721 spike S4).
  it('keeps the query string and the #fragment', async () => {
    expect(await landOn(routes, '/?lang=nl&q=x#merge-queue')).toBe('/po/home/main?lang=nl&q=x#merge-queue');
  });

  it('adds nothing when there is nothing to keep', async () => {
    expect(await landOn(routes, '/')).toBe('/po/home/main');
  });

  it("lets the target's own query string and fragment win", async () => {
    expect(await landOn(routes, '/search?lang=nl&scope=mine#top')).toBe('/find?lang=nl&scope=all#results');
  });
});
