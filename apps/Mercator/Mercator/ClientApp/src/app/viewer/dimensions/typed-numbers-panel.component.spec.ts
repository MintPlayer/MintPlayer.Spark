import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { TypedNumberRow } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { TypedNumbersPanelComponent, type TypedNumbersAction } from './typed-numbers-panel.component';

// The typed numbers panel (annotation PRD D23): rows in, zoom and actions out. Invented numbers.

const row = (id: string, typed: string, measured: string, difference: number, over: Partial<TypedNumberRow> = {}): TypedNumberRow => ({
  id,
  typed,
  measured,
  difference,
  decimals: 2,
  unit: '',
  differs: Math.abs(difference) > 0.005,
  settled: false,
  marked: Math.abs(difference) > 0.005,
  at: [10, 20],
  ...over,
});

const ROWS: TypedNumberRow[] = [row('a', '12.50', '12.40', 0.1), row('b', '8.00', '8.00', 0), row('c', '5.00', '5.30', -0.3, { settled: true, marked: false })];

describe('TypedNumbersPanelComponent', () => {
  let fixture: ComponentFixture<TypedNumbersPanelComponent>;
  let acted: TypedNumbersAction[];
  let zoomed: TypedNumberRow[];

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const all = (mark: string): HTMLElement[] => [...root().querySelectorAll<HTMLElement>(`[data-${mark}]`)];
  const rowIds = (): string[] => all('typed-row').map((r) => r.dataset['typedRow']!);
  const tick = async (id: string, on = true): Promise<void> => {
    fixture.debugElement.query(By.css(`[data-typed-tick="${id}"]`)).triggerEventHandler('checkedChange', on);
    await settle();
  };
  const click = async (mark: string): Promise<void> => {
    root().querySelector<HTMLElement>(`[data-${mark}]`)!.click();
    await settle();
  };
  const open = async (rows: readonly TypedNumberRow[] = ROWS): Promise<void> => {
    fixture = TestBed.createComponent(TypedNumbersPanelComponent);
    fixture.componentRef.setInput('rows', rows);
    fixture.componentInstance.zoom.subscribe((r) => zoomed.push(r));
    fixture.componentInstance.act.subscribe((a) => acted.push(a));
    await settle();
  };

  beforeEach(() => {
    acted = [];
    zoomed = [];
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
  });

  it('lists every typed number with its measured length and the difference, and marks the ones that differ', async () => {
    await open();
    expect(rowIds()).toEqual(['a', 'b', 'c']);
    const first = all('typed-row')[0];
    expect(first.querySelector('[data-typed-text]')!.textContent).toBe('12.50');
    expect(first.querySelector('[data-typed-measured-text]')!.textContent).toBe('12.40');
    expect(first.querySelector('[data-typed-difference]')!.textContent).toBe('+0.10');
    expect(all('typed-row').map((r) => r.dataset['typedStatus'])).toEqual(['marked', 'same', 'meant']);
  });

  it('shows only the numbers that differ when asked', async () => {
    await open();
    fixture.debugElement.query(By.css('[data-typed-only-differing]')).triggerEventHandler('checkedChange', true);
    await settle();
    expect(rowIds()).toEqual(['a', 'c']);
  });

  it('goes to a dimension when its zoom button is pressed', async () => {
    await open();
    await click('typed-zoom="a"');
    expect(zoomed.map((r) => r.id)).toEqual(['a']);
  });

  it('uses the measured length for the ticked rows, one or several', async () => {
    await open();
    expect(root().querySelector<HTMLButtonElement>('[data-typed-measured]')!.disabled).toBe(true);
    await tick('a');
    await tick('c');
    await click('typed-measured');
    expect(acted).toEqual([{ mode: 'measured', ids: ['a', 'c'] }]);
  });

  it('says that a number is meant this way for the rows that are not settled yet', async () => {
    await open();
    await tick('a');
    await tick('c');
    await click('typed-settle');
    expect(acted).toEqual([{ mode: 'settle', ids: ['a'] }]);
  });

  it('marks a settled number again', async () => {
    await open();
    await tick('c');
    await click('typed-unsettle');
    expect(acted).toEqual([{ mode: 'unsettle', ids: ['c'] }]);
  });

  it('drops the tick of a dimension that left the list', async () => {
    await open();
    await tick('a');
    fixture.componentRef.setInput('rows', [ROWS[1]]);
    await settle();
    fixture.componentRef.setInput('rows', ROWS);
    await settle();
    expect(root().querySelector<HTMLButtonElement>('[data-typed-measured]')!.disabled).toBe(true);
  });

  it('says so when no dimension has a typed number', async () => {
    await open([]);
    expect(all('typed-empty')[0].textContent).toContain('app.typedNone');
  });
});
