import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewRequest } from '../view.protocol';
import { SurveyCodesPanelComponent } from './survey-codes-panel.component';
import { codedRows, codeLibrary, codesHost, keptOf } from './survey-codes.testing';

// What the codes of a drawing leave open, and the redraw of its lines (docs/mercator_surveying_PRD.md D17, D18).

const OFFICE = codeLibrary('Office', 'gb ml .bo');

describe('SurveyCodesPanelComponent', () => {
  let fixture: ComponentFixture<SurveyCodesPanelComponent>;
  let made: ReturnType<typeof codesHost>;
  let picked: string[];

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const all = (mark: string): HTMLElement[] => [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(`[data-${mark}]`)];
  const click = async (element: HTMLElement | undefined): Promise<void> => {
    element!.click();
    await settle();
  };
  const problem = (id: string): HTMLElement => all('code-problem').find((element) => element.dataset['codeProblem'] === id)!;
  const inside = (element: HTMLElement, mark: string): HTMLElement[] => [...element.querySelectorAll<HTMLElement>(`[data-${mark}]`)];
  const sent = <T extends ViewRequest['type']>(type: T) => made.page.send.mock.calls.map(([request]) => request).filter((request) => request.type === type) as Extract<ViewRequest, { type: T }>[];
  const open = async (codes: string, libraries = [OFFICE]): Promise<void> => {
    made = codesHost(libraries);
    made.host.receive({ type: 'surveyCodes', codes: [keptOf(libraries[0])] });
    made.show(codedRows(codes));
    fixture = TestBed.createComponent(SurveyCodesPanelComponent);
    fixture.componentRef.setInput('host', made.host);
    fixture.componentInstance.picked.subscribe((handle) => picked.push(handle));
    await settle();
  };

  beforeEach(() => {
    picked = [];
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => `${key} {0}|{1}` } }] });
  });

  it('takes a suggestion for all the points with the mistake, and for one that is picked', async () => {
    await open('gbs, gbe, mls, mk, mk, mle');
    const typo = problem('unknown mk');
    expect(typo.textContent).toContain('app.pointsCount 2');
    expect(inside(typo, 'code-fix')[0].textContent).toBe('app.codesFix ml|{1}');
    await click(inside(typo, 'code-fix')[0]);
    expect(sent('changeCodes')[0].changes).toEqual([{ handle: '103', code: 'ml' }, { handle: '104', code: 'ml' }]);

    await click(inside(problem('unknown mk'), 'code-point')[1]);
    expect(picked).toEqual(['104']);
    await click(inside(problem('unknown mk'), 'code-fix')[0]);
    expect(sent('changeCodes')[1].changes).toEqual([{ handle: '104', code: 'ml' }]);
    // A second click is for all of them again.
    await click(inside(problem('unknown mk'), 'code-point')[1]);
    await click(inside(problem('unknown mk'), 'code-right')[0]);
    expect(sent('changeCodes')[2].changes).toEqual([{ handle: '103', checked: 'mk' }, { handle: '104', checked: 'mk' }]);
  });

  it('names the point at which a forgotten line ends', async () => {
    await open('gbs, gb, gbs, gbe');
    const later = problem('startLater gbs');
    expect(inside(later, 'code-fix')[0].textContent).toBe('app.codesFixEnd gbe|2');
    await click(inside(later, 'code-fix')[0]);
    expect(sent('changeCodes')[0].changes).toEqual([{ handle: '101', code: 'gbe' }]);
    expect(inside(later, 'code-add')).toEqual([]);
  });

  it('takes another code that is typed', async () => {
    await open('gbs, gbe, xx 5');
    await click(inside(problem('unknown xx'), 'code-other')[0]);
    const field = inside(problem('unknown xx'), 'code-typed')[0] as HTMLInputElement;
    field.value = 'bo';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(sent('changeCodes')[0].changes).toEqual([{ handle: '102', code: 'bo 5' }]);
    expect(all('code-typed')).toEqual([]);
  });

  it('adds an unknown code to the library, which takes its problem away', async () => {
    await open('hgs, hg, hge');
    await click(inside(problem('unknown hgs'), 'code-add')[0]);
    expect((all('code-row-code')[0] as HTMLInputElement).value).toBe('hg');
    (all('code-row-layer')[0] as HTMLInputElement).value = ' Hedges ';
    await click(all('code-row-ok')[0]);
    expect(made.source.add).toHaveBeenCalledWith(OFFICE.id, [expect.objectContaining({ code: 'hg', name: 'hg', kind: 'Line', layer: 'Hedges' })]);
    expect(all('code-problem')).toEqual([]);
    expect(all('codes-no-problems')).toHaveLength(1);
  });

  it('copies a code that another library has', async () => {
    const other = codeLibrary('Other', 'hg');
    await open('hgs, hge', [OFFICE, other]);
    await click(inside(problem('unknown hgs'), 'code-copy')[0]);
    expect(made.source.add).toHaveBeenCalledWith(OFFICE.id, [other.features[0]]);
  });

  it('says why a code could not be added', async () => {
    await open('hgs, hge', [OFFICE, codeLibrary('Other', 'hg')]);
    made.source.add.mockResolvedValue('No such library.');
    all('code-copy')[0].click();
    await vi.waitFor(async () => {
      await settle();
      expect(all('codes-refused')[0]?.textContent).toContain('No such library.');
    });
  });

  it('shows a redraw before it is done, follows the corrections, and draws', async () => {
    await open('gbs, gbe');
    expect(all('codes-changed')[0].textContent).toBe('app.codesChanged 2|{1}');
    await click(all('codes-look')[0]);
    const done = { added: 1, changed: 0, removed: 0, same: 0, points: 0, byHand: [{ handle: 'F', cell: null }], erased: 0, locked: ['Walls'] };
    made.host.receive({ type: 'codesPlanned', seq: sent('planCodes')[0].seq, done, add: [], remove: [], byHand: [] });
    await settle();
    expect(all('codes-plan-line').map((line) => line.dataset['codesPlanLine'])).toEqual(['add', 'by-hand', 'locked']);

    made.show(codedRows('gbs, gb'));
    await settle();
    expect(sent('planCodes')).toHaveLength(2);
    made.host.receive({ type: 'codesPlanned', seq: sent('planCodes')[1].seq, done: { ...done, added: 0, byHand: [], locked: [] }, add: [], remove: [], byHand: [] });
    await settle();
    expect(all('codes-plan')[0].textContent).toContain('app.codesPlanNothing');

    all('codes-all')[0].querySelector('input')!.click();
    await settle();
    expect(sent('planCodes')[2].all).toBe(true);
    made.host.receive({ type: 'codesPlanned', seq: sent('planCodes')[2].seq, done, add: [], remove: [], byHand: [] });
    await settle();
    await click(all('codes-draw')[0]);
    expect(sent('drawCodes')[0]).toMatchObject({ all: true, draw: [{ codes: { library: OFFICE.id } }] });
  });

  it('drops the preview when the window closes', async () => {
    await open('gbs, gbe');
    await click(all('codes-look')[0]);
    fixture.destroy();
    expect(made.host.previewing()).toBe(false);
  });
});
