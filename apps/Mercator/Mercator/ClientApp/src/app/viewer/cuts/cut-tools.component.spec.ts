import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneSection } from '../images/image-setup';
import { CutToolsComponent } from './cut-tools.component';
import { SceneCuts } from './scene-cuts';

// The cuts under a 3D picture (docs/mercator_3d_views_PRD.md D34): the buttons, and the numbers of the one that is chosen.

describe('CutToolsComponent', () => {
  let fixture: ComponentFixture<CutToolsComponent>;
  let cuts: SceneCuts;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const find = <T extends HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-${mark}]`);
  const field = (key: string): HTMLInputElement => (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(`[data-cut-field="${key}"]`)!;
  const type = async (key: string, value: string): Promise<void> => {
    field(key).value = value;
    field(key).dispatchEvent(new Event('change'));
    await settle();
  };
  const click = async (mark: string): Promise<void> => {
    find<HTMLButtonElement>(mark)!.click();
    await settle();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
    cuts = new SceneCuts();
    fixture = TestBed.createComponent(CutToolsComponent);
    fixture.componentRef.setInput('cuts', cuts);
    fixture.componentRef.setInput('ready', true);
    await settle();
  });

  it('waits for a face, and offers the middle as long as it does', async () => {
    const middle = vi.fn();
    fixture.componentInstance.middle.subscribe(middle);
    expect([find('cut-waiting'), find('cut-settings'), find('cut-off')]).toEqual([null, null, null]);
    await click('cut-section');
    expect(cuts.waiting()).toBe(true);
    await click('cut-middle="front"');
    expect(middle).toHaveBeenCalledWith('front');
    await click('cut-section');
    expect([cuts.waiting(), find('cut-waiting')]).toEqual([false, null]);
  });

  it('shows the numbers of a plane in the unit of the window, and takes others', async () => {
    fixture.componentRef.setInput('measure', { unit: 1000, origin: [0, 0, 12] });
    cuts.add({ kind: 'plane', at: [0, 0, 40_000], normal: [0, 0, 1] });
    await settle();
    expect([field('position').value, field('tilt').value, field('turn').disabled, field('thickness').value]).toEqual(['52', '0', true, '']);
    await type('position', '50.25');
    expect(cuts.cut()).toMatchObject({ kind: 'plane', at: [0, 0, 38_250] });
    await type('tilt', '90');
    await type('turn', '90');
    expect((cuts.cut() as { normal: number[] }).normal.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 1, 0]);
    // Nothing typed leaves the number that it has.
    await type('tilt', '');
    expect(field('tilt').value).toBe('90');
  });

  it('makes a slice of a plane by a thickness, and a plane again without', async () => {
    cuts.add({ kind: 'plane', at: [0, 0, 10], normal: [0, 0, 1] });
    await settle();
    await type('thickness', '2.5');
    expect(cuts.cut()).toMatchObject({ kind: 'slice', thickness: 2.5, at: [0, 0, 10] });
    expect(find('cut-flip')).toBeNull();
    await type('thickness', '');
    expect(cuts.cut()).toMatchObject({ kind: 'plane', at: [0, 0, 10] });
  });

  it('flips a plane, whose height stays what it is', async () => {
    cuts.add({ kind: 'plane', at: [0, 0, 10], normal: [0, 0, 1] });
    await settle();
    await click('cut-flip');
    expect(cuts.cut()).toMatchObject({ at: [0, 0, 10] });
    expect((cuts.cut() as { normal: number[] }).normal[2]).toBe(-1);
    expect(field('position').value).toBe('10');
  });

  it('gives a box its sizes and its turn, and never none', async () => {
    cuts.add({ kind: 'box', center: [0, 0, 0], size: [10, 20, 30], turn: 0 });
    await settle();
    expect(['width', 'depth', 'height', 'turn'].map((key) => field(key).value)).toEqual(['10', '20', '30', '0']);
    await type('depth', '5');
    await type('turn', '180');
    await type('height', '-4');
    expect(cuts.cut()).toMatchObject({ size: [10, 5, 0.001], turn: Math.PI });
    expect(find('cut-facing')).toBeNull();
  });

  it('shows everything whole for a moment, and takes one away', async () => {
    cuts.add({ kind: 'plane', at: [0, 0, 10], normal: [0, 0, 1] });
    cuts.add({ kind: 'box', center: [0, 0, 0], size: [1, 1, 1], turn: 0 });
    await settle();
    await click('cut-off');
    expect([cuts.active(), find('cut-settings')]).toEqual([[], null]);
    await click('cut="box"');
    expect([cuts.off(), cuts.chosen()]).toEqual([false, -1]);
    await click('cut="box"');
    await click('cut-remove');
    expect(cuts.all().map(({ kind }) => kind)).toEqual(['plane']);
  });

  it('keeps a cut as a section, and lists those that were kept', async () => {
    const section: SceneSection = { id: 's1', name: 'A', board: 0, drawing: false, cut: { kind: 'plane', at: { x: 0, y: 0, z: 10 }, normal: { x: 0, y: 0, z: 1 } } };
    const sections = { editable: signal(true), error: signal<string | null>(null), rename: vi.fn() };
    const [keep, use, discard, moved] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const { instance } = { instance: fixture.componentInstance };
    instance.keep.subscribe(keep);
    instance.use.subscribe(use);
    instance.discard.subscribe(discard);
    instance.moved.subscribe(moved);
    cuts.add({ kind: 'plane', at: [0, 0, 10], normal: [0, 0, 1] });
    await settle();
    // A window without a place to keep them has no button for it.
    expect([find('cut-keep'), find('section-list-toggle')]).toEqual([null, null]);
    fixture.componentRef.setInput('sections', sections);
    await settle();
    await click('cut-keep');
    expect(keep).toHaveBeenCalledOnce();

    cuts.link('s1');
    fixture.componentRef.setInput('listed', [section]);
    await settle();
    expect([find('cut="plane"')!.textContent, find('cut-keep'), find('cut-remove')]).toEqual([expect.stringContaining('A'), null, null]);
    await type('position', '12');
    expect(moved).toHaveBeenCalledOnce();
    const name = find<HTMLInputElement>('section-name')!;
    name.value = ' North ';
    name.dispatchEvent(new Event('change'));
    expect([sections.rename.mock.calls, name.value]).toEqual([[['s1', 'North']], 'A']);
    await click('section-list-toggle');
    expect(find('section-use')!.getAttribute('aria-pressed')).toBe('true');
    await click('section-use');
    await click('section-remove');
    expect([use.mock.calls, discard.mock.calls]).toEqual([[[section]], [[section]]]);

    sections.editable.set(false);
    await settle();
    expect([find<HTMLButtonElement>('section-remove')!.disabled, find<HTMLButtonElement>('section-use')!.disabled]).toEqual([true, false]);
  });

  it('says what could not be filled', async () => {
    fixture.componentRef.setInput('unfilled', ['R1', 'C3']);
    await settle();
    expect(find('cut-unfilled')!.textContent).toContain('R1, C3');
  });
});
