import { describe, expect, it } from 'vitest';
import type { ViewRequest } from '../view.protocol';
import { KEPT } from './survey-codes-host';
import type { CodesDrawn } from './survey-codes.protocol';
import { codedRows, codeLibrary, codeRow, codesHost, keptOf } from './survey-codes.testing';

const OFFICE = codeLibrary('Office', 'gb ml .bo');
const STARTER = codeLibrary('Trimble', 'gb', { starter: true });
const DONE: CodesDrawn = { added: 2, changed: 0, removed: 1, same: 0, points: 0, byHand: [{ handle: 'AB', cell: 3 }], erased: 0, locked: [] };

/** The codes' requests, without those of the points. */
const sent = <T extends ViewRequest['type']>(page: ReturnType<typeof codesHost>['page'], type: T) => page.send.mock.calls.map(([request]) => request).filter((request) => request.type === type) as Extract<ViewRequest, { type: T }>[];

describe('SurveyCodesHost (surveying PRD D13, D16, D18)', () => {
  it('reads each survey with the codes it was drawn with', () => {
    const { host, show } = codesHost([OFFICE]);
    host.receive({ type: 'surveyCodes', codes: [keptOf(OFFICE)] });
    show(codedRows('gbs, gb, xx'));
    const [survey] = host.surveys();
    expect(host.surveys()).toHaveLength(1);
    expect(survey).toMatchObject({ chosen: KEPT, kept: { name: 'Office' }, reading: { known: 2, lines: 1 } });
    // The unknown code, and the line without an end.
    expect(host.problems()).toBe(2);
    // The two known ones were never drawn.
    expect(host.changed()).toBe(2);
  });

  it('keeps a row as it was drawn when the library has changed it, and takes the codes that came since', () => {
    const library = codeLibrary('Office', 'gb hg', { features: [codeRow('gb', 'Point'), codeRow('hg')] });
    const { host, show } = codesHost([library]);
    host.receive({ type: 'surveyCodes', codes: [keptOf(codeLibrary('Office', 'gb'))] });
    show(codedRows('gbs, gbe, hgs, hge'));
    expect(host.surveys()[0].codes?.rows.map(({ code, kind }) => [code, kind])).toEqual([['gb', 'Line'], ['hg', 'Line']]);
    // Chosen anew, the library counts as it is now.
    host.choose(host.surveys()[0], { library: library.id });
    expect(host.surveys()[0].codes?.rows[0].kind).toBe('Point');
    expect(host.changed()).toBe(0);
  });

  it('says nothing of points that no codes were chosen for, and reads them once a library is', () => {
    const { host, show } = codesHost([codeLibrary('Spaced', 'gb', { writing: 'Spaced' })]);
    show([...codedRows('gbs, gbe', {}), { ...codedRows('')[0], handle: '200', run: 7 }]);
    expect(host.surveys()).toMatchObject([{ runs: [null], chosen: null, codes: null, reading: null }]);
    expect(host.problems() + host.changed()).toBe(0);
    expect(host.drawable()).toBe(false);
    host.choose(host.surveys()[0], { library: 'codelibraries/Spaced' });
    // These codes are written in one word, whatever the library says.
    expect(host.surveys()[0]).toMatchObject({ codes: { writing: 'Glued', runs: [null] }, reading: { lines: 1 } });
    host.choose(host.surveys()[0], { writing: 'Spaced' });
    expect(host.surveys()[0].reading).toMatchObject({ lines: 0, known: 0 });
    expect(host.drawable()).toBe(true);
  });

  it('starts a survey that never had lines with the library that fits it best, once the codes are shown (survey upload PRD D14)', () => {
    const { host, show } = codesHost([codeLibrary('Other', 'xx'), OFFICE, STARTER]);
    show(codedRows('gbs, gbe', {}));
    // Nobody asked for lines yet, so the points have no problems.
    expect(host.surveys()[0].chosen).toBeNull();
    expect(host.problems() + host.changed()).toBe(0);
    host.shown.set(true);
    expect(host.surveys()[0]).toMatchObject({ chosen: OFFICE.id, reading: { lines: 1, known: 2 } });
    expect(host.drawable()).toBe(true);
    // What the user chooses wins, also when that is none.
    host.choose(host.surveys()[0], { library: null });
    expect(host.surveys()[0].chosen).toBeNull();
  });

  it('leaves a survey alone whose codes are remarks, which no library knows', () => {
    const { host, show } = codesHost([OFFICE, STARTER]);
    show(codedRows('gate, see photo, old wall', {}));
    host.shown.set(true);
    expect(host.surveys()[0].chosen).toBeNull();
  });

  it('adds a code to a library of theirs, and beside a starter for this drawing', async () => {
    const { host, source, show } = codesHost([OFFICE, STARTER]);
    show(codedRows('hgs, hge', {}));
    expect(host.targetOf(OFFICE.id)).toBe('Office');
    expect(await host.add(OFFICE.id, codeRow('hg'))).toBeNull();
    expect(source.add).toHaveBeenCalledWith(OFFICE.id, [codeRow('hg')]);

    expect(host.targetOf(STARTER.id)).toBeNull();
    host.choose(host.surveys()[0], { library: STARTER.id });
    expect(host.problems()).toBe(2);
    expect(await host.add(STARTER.id, codeRow('hg'))).toBeNull();
    expect(source.add).toHaveBeenCalledTimes(1);
    expect(host.problems()).toBe(0);
    host.opened();
    expect(host.codesOf(STARTER, 'Glued', []).rows).toHaveLength(1);
  });

  it('corrects codes, and marks those that are right, as the drawing has them', () => {
    const { host, page, show } = codesHost([OFFICE]);
    show(codedRows('xx, yy'));
    const [a, b] = host.surveys()[0].points;
    host.correct([{ point: a, code: 'gbs' }]);
    host.right([a, b]);
    expect(sent(page, 'changeCodes').map(({ changes }) => changes)).toEqual([[{ handle: '100', code: 'gbs' }], [{ handle: '100', checked: 'xx' }, { handle: '101', checked: 'yy' }]]);
    page.mayEdit.mockReturnValue(false);
    host.correct([{ point: a, code: 'gb' }]);
    expect(sent(page, 'changeCodes')).toHaveLength(2);
  });

  it('takes along what of the style drawings the used rows name', async () => {
    const { host, styles } = codesHost([]);
    const library = codeLibrary('Office', '', { features: [codeRow('gb', 'Line', { lineStyle: 'ISO02W100' }), codeRow('bo', 'Point', { symbol: 'Style$Tree' }), codeRow('p', 'Point', { symbol: 'Gone$Pole' }), codeRow('ml', 'Line', { lineStyle: 'Style$Wall' })] });
    const codes = host.codesOf(library, 'Glued', []);
    expect((await host.toDraw(codes, ['gbs', 'bo', 'p'])).uses).toEqual({ builtIn: ['ISO02W100'], library: [{ items: ['Style$Tree'] }] });
    styles.refresh.mockClear();
    expect((await host.toDraw(codes, ['x'])).uses).toEqual({ builtIn: [], library: [] });
    expect(styles.refresh).not.toHaveBeenCalled();
  });
});

describe('a redraw (surveying PRD D17)', () => {
  const drawing = () => {
    const made = codesHost([OFFICE]);
    made.host.receive({ type: 'surveyCodes', codes: [keptOf(OFFICE)] });
    made.show(codedRows('gbs, gbe'));
    return made;
  };
  const line = { vertices: [[0, 0, 0], [1, 1, 0]] as const, closed: false };

  it('shows what it would do, and nothing is drawn', async () => {
    const { host, page } = drawing();
    const looking = host.look();
    expect(host.state()).toBe('planning');
    const [request] = sent(page, 'planCodes');
    expect(request).toMatchObject({ owner: 'A', all: false, draw: [{ codes: { runs: [1] } }] });
    host.receive({ type: 'codesPlanned', seq: request.seq, done: DONE, add: [line], remove: [], byHand: [line] });
    await looking;
    expect(host.state()).toBe('ready');
    expect(host.plan()).toMatchObject({ done: DONE, add: [line] });
    expect(page.redraw).toHaveBeenCalled();
    host.selectByHand();
    expect(page.select).toHaveBeenCalledWith(DONE.byHand);
    host.cancel();
    expect(host.plan()).toBeNull();
    expect(sent(page, 'drawCodes')).toEqual([]);
  });

  it('drops an answer that a later look or a cancel made void', async () => {
    const { host, page } = drawing();
    const first = host.look();
    const second = host.look();
    const [a, b] = sent(page, 'planCodes');
    host.receive({ type: 'codesPlanned', seq: b.seq, done: DONE, add: [], remove: [line], byHand: [] });
    host.receive({ type: 'codesPlanned', seq: a.seq, done: { ...DONE, added: 9 }, add: [], remove: [], byHand: [] });
    await Promise.all([first, second]);
    expect(host.plan()?.done.added).toBe(2);

    const third = host.look();
    host.cancel();
    host.receive({ type: 'codesPlanned', seq: sent(page, 'planCodes')[2].seq, done: DONE, add: [], remove: [], byHand: [] });
    await third;
    expect(host.plan()).toBeNull();
  });

  it('draws, tells what was drawn, and reads the survey with its own codes again', async () => {
    const { host, page } = drawing();
    host.choose(host.surveys()[0], { library: OFFICE.id });
    host.previewing.set(true);
    const work = host.draw();
    await Promise.resolve();
    // Its own edit changes the points, which asks for no new look.
    await host.look();
    expect(sent(page, 'planCodes')).toEqual([]);
    const [request] = sent(page, 'drawCodes');
    host.receive({ type: 'codesDrawn', seq: request.seq, done: DONE });
    await work;
    expect(page.drawn).toHaveBeenCalledWith(DONE);
    expect(host.previewing()).toBe(false);
    expect(host.surveys()[0].chosen).toBe(KEPT);
  });

  it('says when it failed, and draws nothing in a tab that only looks', async () => {
    const { host, page } = drawing();
    const work = host.draw();
    await Promise.resolve();
    host.receive({ type: 'codesDrawn', seq: sent(page, 'drawCodes')[0].seq, done: null });
    await work;
    expect(host.state()).toBe('failed');
    page.mayEdit.mockReturnValue(false);
    await host.draw();
    expect(sent(page, 'drawCodes')).toHaveLength(1);
  });
});
