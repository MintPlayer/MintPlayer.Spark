import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { AutoInput, AutoResult, type AutorouteRun, type AutorouteStarter } from '@mintplayer/mercator-pcb';
import type { AutorouteSettings } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutorouteSettingsKept } from './autoroute-settings';
import { autorouteBeside, workersFor } from './autoroute-workers';
import { PcbAutorouteDialogComponent } from './pcb-autoroute-dialog.component';

// AUTOROUTE on the page: its settings, and the router beside it (docs/mercator_pcb_quality_PRD.md Q-D30, Q-D31).

describe("AUTOROUTE's form", () => {
  let fixture: ComponentFixture<PcbAutorouteDialogComponent>;
  let answers: AutorouteSettings[];

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const boxes = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>('[data-pcb-autoroute-layer] input')];
  const apply = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('[data-pcb-autoroute-apply]')!;

  beforeEach(async () => {
    // jsdom has neither of them.
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
    fixture = TestBed.createComponent(PcbAutorouteDialogComponent);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('form', { settings: { aim: 'vias', layers: 1 }, copperCount: 2, layerNames: ['Top', 'Bottom'] });
    answers = [];
    fixture.componentInstance.submitted.subscribe((settings) => answers.push(settings));
    await settle();
  });
  afterEach(() => fixture.destroy());

  it('starts from the settings there are, and answers with what is chosen', async () => {
    const aim = document.querySelector<HTMLSelectElement>('[data-pcb-autoroute-aim] select')!;
    expect(aim.selectedOptions[0].textContent?.trim()).toBe('app.pcbAutorouteVias');
    expect(boxes().map(({ checked }) => checked)).toEqual([true, false]);
    aim.value = [...aim.options].find((option) => option.textContent?.trim() === 'app.pcbAutorouteLength')!.value;
    aim.dispatchEvent(new Event('change', { bubbles: true }));
    boxes()[1].click();
    await settle();
    apply().click();
    expect(answers).toEqual([{ aim: 'length', layers: 3 }]);
  });

  it('asks for at least one layer', async () => {
    boxes()[0].click();
    await settle();
    expect(apply().disabled).toBe(true);
  });
});

describe("AUTOROUTE's settings of last time", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('are few vias and short tracks on every layer before the first time', () => {
    expect(new AutorouteSettingsKept().of('drawings/1', 4)).toEqual({ aim: 'balanced', layers: 15 });
  });

  it('keep what it goes for in the browser, and the layers with the drawing', () => {
    const kept = new AutorouteSettingsKept();
    kept.keep('drawings/1', { aim: 'length', layers: 2 });
    expect(kept.of('drawings/1', 2)).toEqual({ aim: 'length', layers: 2 });
    expect(kept.of('drawings/2', 2)).toEqual({ aim: 'length', layers: 3 });
    expect(new AutorouteSettingsKept().of('drawings/1', 2)).toEqual({ aim: 'length', layers: 3 });
  });

  it('take every layer when the board has none of the chosen ones any more', () => {
    const kept = new AutorouteSettingsKept();
    kept.keep('drawings/1', { aim: 'balanced', layers: 8 });
    expect(kept.of('drawings/1', 2).layers).toBe(3);
  });
});

describe('the autorouter beside the page', () => {
  it('leaves the page and the rest of the computer a core each, and takes four workers at most', () => {
    expect([1, 2, 4, 8, 32].map(workersFor)).toEqual([1, 1, 2, 4, 4]);
  });

  it('gives what its workers find', async () => {
    const found = new AutoResult();
    const start: AutorouteStarter = () => ({ result: Promise.resolve(found), stop: () => undefined, drop: () => undefined });
    expect(await autorouteBeside(start)(new AutoInput(), () => undefined).result).toBe(found);
  });

  it('routes on the page when no worker comes to a result', async () => {
    const start: AutorouteStarter = () => ({ result: Promise.reject(new Error('no worker')), stop: () => undefined, drop: () => undefined });
    const { total, unrouted } = await autorouteBeside(start)(new AutoInput(), () => undefined).result;
    expect([total, unrouted]).toEqual([0, []]);
  });

  it('passes a stop and a drop on', () => {
    const did: string[] = [];
    const start: AutorouteStarter = (): AutorouteRun => ({ result: new Promise(() => undefined), stop: () => did.push('stop'), drop: () => did.push('drop') });
    const run = autorouteBeside(start)(new AutoInput(), () => undefined);
    run.stop();
    run.drop();
    expect(did).toEqual(['stop', 'drop']);
  });
});
