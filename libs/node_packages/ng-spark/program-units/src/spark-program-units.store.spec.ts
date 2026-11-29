import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, UrlTree } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { ProgramUnitsConfiguration } from '@mintplayer/ng-spark/models';
import { SparkService } from '@mintplayer/ng-spark/services';
import { reloadProgramUnitsOn, SparkProgramUnitsStore } from './spark-program-units.store';
import { StubComponent } from '../../src/test-utils';

/**
 * The menu's single source of truth (#728 Dec6): both frames render from the store, and the return navigation reads it.
 * Everything comes from the server response, both levels are sorted by `order`, every unit is classified once, a
 * group left without a unit is not shown, and the caller-scoped response is fetched again whenever the caller changes.
 */

const config = (): ProgramUnitsConfiguration => ({
  programUnitGroups: [
    {
      id: 'g2', name: { en: 'Second' }, order: 2,
      programUnits: [
        { id: 'u-status', name: { en: 'Status' }, type: 'url', url: 'https://status.example.com', order: 1 },
        { id: 'u-setup', name: { en: 'Setup' }, type: 'url', url: '/merge-queue/setup?provider=github#permissions', order: 2 },
      ],
    },
    {
      id: 'g1', name: { en: 'First' }, order: 1,
      programUnits: [
        { id: 'u-b', name: { en: 'B' }, type: 'query', queryId: 'q-b', alias: 'bees', order: 2 },
        { id: 'u-a', name: { en: 'A' }, type: 'persistentObject', persistentObjectId: 'po-a', alias: 'start-page', objectId: 'start', order: 1 },
      ],
    },
    {
      // Only a url that is not http(s): nothing of it is shown, so the group is not shown either.
      id: 'g3', name: { en: 'Scripts' }, order: 3,
      programUnits: [{ id: 'u-script', name: { en: 'Script' }, type: 'url', url: 'javascript:alert(1)', order: 1 }],
    },
  ],
});

/** Lets the root effects run and every pending load settle. */
async function flush(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    TestBed.tick();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}

describe('SparkProgramUnitsStore', () => {
  const getProgramUnits = vi.fn(async () => config());

  beforeEach(() => {
    getProgramUnits.mockReset();
    getProgramUnits.mockImplementation(async () => config());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: StubComponent }]),
        { provide: SparkService, useValue: { getProgramUnits } },
      ],
    });
  });

  it('sorts both levels by order and classifies every unit once', async () => {
    const store = TestBed.inject(SparkProgramUnitsStore);
    await store.whenLoaded();

    const groups = store.groups();
    expect(groups.map(g => g.id)).toEqual(['g1', 'g2']);
    expect(groups[0].entries.map(e => e.unit.id)).toEqual(['u-a', 'u-b']);

    // A query or persistentObject unit: its router commands, active on its page and below it.
    const [poEntry, queryEntry] = groups[0].entries;
    expect(poEntry.route).toEqual(['/po', 'start-page', 'start']);
    expect(queryEntry.route).toEqual(['/query', 'bees']);
    expect(queryEntry.active).toEqual({ exact: false });
    expect(queryEntry.href).toBeUndefined();

    // Another site: the parsed href, no route.
    const [external, internal] = groups[1].entries;
    expect(external.href).toBe('https://status.example.com/');
    expect(external.route).toBeUndefined();

    // Into the application: a url tree, active on exactly its path whatever the fragment.
    expect(internal.route).toBeInstanceOf(UrlTree);
    expect(internal.route!.toString()).toBe('/merge-queue/setup?provider=github#permissions');
    expect(internal.active).toEqual({ paths: 'exact', queryParams: 'subset', fragment: 'ignored', matrixParams: 'ignored' });
  });

  it('drops a group with no unit left to show', async () => {
    const store = TestBed.inject(SparkProgramUnitsStore);
    await store.whenLoaded();

    expect(store.groups().map(g => g.id)).not.toContain('g3');
  });

  it('loads once on its own, with no frame on the page, and shares that load with an early caller', async () => {
    const store = TestBed.inject(SparkProgramUnitsStore);
    // A page entry (the return navigation) asks before the root effect has run.
    const loaded = store.whenLoaded();
    await flush();
    await loaded;

    expect(getProgramUnits).toHaveBeenCalledTimes(1);
    expect(store.groups().length).toBe(2);
    // Asking again after the load does not fetch again.
    await store.whenLoaded();
    expect(getProgramUnits).toHaveBeenCalledTimes(1);
  });

  it('fetches again when the SPARK_AUTH_STATE signal changes (sign-in/out)', async () => {
    const authState = signal<unknown>(null);
    TestBed.overrideProvider(SPARK_AUTH_STATE, { useValue: authState.asReadonly() });

    TestBed.inject(SparkProgramUnitsStore);
    await flush();
    expect(getProgramUnits).toHaveBeenCalledTimes(1);

    authState.set({ userName: 'alice' });
    await flush();
    expect(getProgramUnits).toHaveBeenCalledTimes(2);
  });

  it('keeps only the latest load when an older response arrives last', async () => {
    let answerFirst!: (value: ProgramUnitsConfiguration) => void;
    getProgramUnits.mockImplementationOnce(() => new Promise(resolve => answerFirst = resolve));
    const store = TestBed.inject(SparkProgramUnitsStore);

    const first = store.reload();
    const latest = store.reload();
    await latest;
    expect(store.groups().map(g => g.id)).toEqual(['g1', 'g2']);

    // The signed-out menu answers after the signed-in one: it must not replace it.
    answerFirst({ programUnitGroups: [] });
    await first;
    expect(store.groups().map(g => g.id)).toEqual(['g1', 'g2']);
  });

  it('leaves the menu empty, without rejecting the effect, when the menu cannot be loaded', async () => {
    getProgramUnits.mockRejectedValue(new Error('offline'));
    const store = TestBed.inject(SparkProgramUnitsStore);
    await flush();

    expect(store.groups()).toEqual([]);
    await expect(store.whenLoaded()).rejects.toThrow('offline');
  });

  it('reloads when a frame\'s token changes, but not for its first value', async () => {
    @Component({ standalone: true, template: '' })
    class Frame {
      readonly token = signal(0);
      constructor() {
        reloadProgramUnitsOn(this.token);
      }
    }

    const fixture = TestBed.createComponent(Frame);
    fixture.detectChanges();
    await flush();
    expect(getProgramUnits).toHaveBeenCalledTimes(1);

    fixture.componentInstance.token.set(1);
    await flush();
    expect(getProgramUnits).toHaveBeenCalledTimes(2);
  });

  it('is the same store for every frame and page on the page', () => {
    @Component({ standalone: true, template: '' })
    class Page {
      readonly store = inject(SparkProgramUnitsStore);
    }

    const page = TestBed.createComponent(Page).componentInstance;
    expect(page.store).toBe(TestBed.inject(SparkProgramUnitsStore));
  });
});
