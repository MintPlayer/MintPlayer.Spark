import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { METRIC_SCALE } from '@mintplayer/mercator-core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { FitPairsTableComponent } from './fit-pairs-table.component';
import type { FitRow } from './fit-rows';

// The table of pairs (docs/mercator_surveying_PRD.md D21): which of them take part.

const row = (key: string, used: boolean): FitRow => ({ key, label: key, used, dx: 0.01, dy: 0, length: 0.01, outside: false, suggested: false });

describe('FitPairsTableComponent', () => {
  let fixture: ComponentFixture<FitPairsTableComponent>;

  const show = async (unused: readonly string[]): Promise<void> => {
    fixture.componentRef.setInput('unused', new Set(unused));
    fixture.componentRef.setInput('rows', ['1', '2', '3'].map((key) => row(key, !unused.includes(key))));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const box = (mark: string): HTMLInputElement => fixture.nativeElement.querySelector(`[${mark}] input`);
  const unused = (): string[] => [...fixture.componentInstance.unused()];

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
    fixture = TestBed.createComponent(FitPairsTableComponent);
    fixture.componentRef.setInput('scale', METRIC_SCALE);
  });

  it('takes one pair out, and back in', async () => {
    await show([]);
    box('data-fit-take="2"').click();
    expect(unused()).toEqual(['2']);
    await show(['2']);
    box('data-fit-take="2"').click();
    expect(unused()).toEqual([]);
  });

  it('takes all of them or none with the tick in the header', async () => {
    await show([]);
    expect(box('data-fit-take-all').checked).toBe(true);
    box('data-fit-take-all').click();
    expect(unused()).toEqual(['1', '2', '3']);
    await show(['1', '2', '3']);
    expect(box('data-fit-take-all').checked).toBe(false);
    box('data-fit-take-all').click();
    expect(unused()).toEqual([]);
  });

  it('shows in the header that only some take part', async () => {
    await show(['3']);
    expect(box('data-fit-take-all').indeterminate).toBe(true);
    box('data-fit-take-all').click();
    expect(unused()).toEqual([]);
  });
});
