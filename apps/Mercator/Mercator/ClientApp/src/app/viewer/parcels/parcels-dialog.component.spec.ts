import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { METRIC_SCALE } from '@mintplayer/mercator-core';
import { reportText } from '@mintplayer/mercator-survey';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewRequest } from '../view.protocol';
import { ParcelsDialogComponent } from './parcels-dialog.component';
import { ParcelsHost } from './parcels-host';
import type { ParcelRead } from './parcels.protocol';

// The parcels form (docs/mercator_surveying_PRD.md D23, D24), with a worker that answers at once. Invented coordinates.

const ring = (x: number, size: number, names: readonly string[]) =>
  [[x, 0], [x + size, 0], [x + size, size], [x, size]].map(([cx, cy], i) => ({ x: cx, y: cy, bulge: 0, name: names[i] }));

const PARCELS: ParcelRead[] = [
  { handle: 'A1', corners: ring(150000, 10, ['1', '2', 'a', 'b']) },
  { handle: 'A2', corners: ring(150010, 20, ['2', 'c', 'd', 'a']) },
];

describe('ParcelsDialogComponent', () => {
  let fixture: ComponentFixture<ParcelsDialogComponent>;
  let host: ParcelsHost;
  let sent: ViewRequest[];
  let crs: WritableSignal<string>;
  let created: Blob[];

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  // The modal renders at the end of the body.
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-parcels-${mark}]`);
  const type = async (mark: string, value: string): Promise<void> => {
    const input = find<HTMLInputElement>(mark)!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  const press = async (mark: string): Promise<void> => {
    find<HTMLButtonElement>(mark)!.click();
    await settle();
  };
  const problems = (): string[] => [...document.querySelectorAll('[data-parcels-problem]')].map((element) => element.getAttribute('data-parcels-problem')!);

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    localStorage.clear();
    sent = [];
    created = [];
    crs = signal('EPSG:31370');
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      created.push(blob as Blob);
      return 'blob:parcels';
    });
    URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
    const lang = { language: signal('en'), t: (key: string) => key.replace('{0}', '') };
    host = new ParcelsHost({
      send: (request) => {
        sent.push(request);
        if (request.type === 'readParcels') queueMicrotask(() => host.receive({ type: 'parcelsRead', seq: request.seq, parcels: PARCELS, leftOut: { open: 1, circles: 0, other: 0 } }));
      },
      scale: () => METRIC_SCALE,
      crs: () => crs(),
      language: () => 'en',
      t: lang.t,
      drawingName: () => 'plan.dxf',
      today: () => '2026-01-02',
    });
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: lang }] });
    fixture = TestBed.createComponent(ParcelsDialogComponent);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('host', host);
    fixture.componentRef.setInput('data', { entities: [{ handle: 'A1', cell: null }, { handle: 'A2', cell: null }] });
    await settle();
  });

  it('asks for the shapes, and lists the parcels first, with their names, areas and a total', async () => {
    expect(sent.filter((request) => request.type === 'readParcels')).toHaveLength(1);
    const names = [...document.querySelectorAll<HTMLInputElement>('[data-parcels-name]')].map((input) => input.value);
    expect(names).toEqual(['A', 'B']);
    expect(document.querySelector('[data-parcels-area="0"]')!.textContent!.trim()).toBe('100.00');
    expect(document.querySelector('[data-parcels-area="1"]')!.textContent!.trim()).toBe('400.00');
    expect(find('total')!.textContent).toContain('500.00');
    expect(find('left-out')).not.toBeNull();
  });

  it('puts a changed name in the report', async () => {
    await type('name="0"', 'North');
    const text = reportText(host.report());
    expect(text).toContain('North');
    expect(text).toContain('100.00 m²');
    expect(text).toContain('150010.000');
  });

  it('refuses the coordinate file until its header is filled, and says what is missing at the field', async () => {
    await press('save-file');
    expect(created).toHaveLength(0);
    expect(problems()).toEqual(expect.arrayContaining(['author', 'surveyorId', 'planDate']));
    expect(problems()).not.toContain('coordinateSystem');
    await type('author', 'A. Surveyor');
    await type('surveyor', '123');
    host.setToday();
    await settle();
    await press('save-file');
    expect(created).toHaveLength(1);
    expect(problems()).toEqual([]);
    expect(await created[0].text()).toContain('A. Surveyor');
  });

  it('says that a drawing outside a Belgian Lambert system has no coordinate file', async () => {
    crs.set('EPSG:4326');
    fixture.componentRef.setInput('data', { entities: [{ handle: 'A1', cell: null }] });
    await settle();
    expect(find('system')!.textContent).toContain('EPSG:4326');
    expect(problems()).toContain('coordinateSystem');
    await type('author', 'A. Surveyor');
    await type('surveyor', '123');
    host.setToday();
    await press('save-file');
    expect(created).toHaveLength(0);
  });

  it('remembers the author and the number in this browser, once a file was made', async () => {
    await type('author', 'A. Surveyor');
    await type('surveyor', '123');
    host.setToday();
    await press('save-file');
    expect(JSON.parse(localStorage.getItem('mercator.parcels.header')!)).toEqual({ author: 'A. Surveyor', surveyorId: '123' });
    const again = new ParcelsHost({ ...{ send: () => undefined, scale: () => METRIC_SCALE, crs: () => crs(), language: () => 'en', t: (key: string) => key, drawingName: () => 'x', today: () => '2026-01-02' } });
    expect(again.author()).toBe('A. Surveyor');
    expect(again.surveyorId()).toBe('123');
  });
});
