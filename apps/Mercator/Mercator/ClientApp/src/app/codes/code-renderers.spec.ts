import { signal, type Type } from '@angular/core';
import { type ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StyleLibraryService } from '../viewer/styles/style-library.service';
import { codeRenderers } from './code-renderers';

/** A code's colour, symbol and line style in its library (docs/mercator_surveying_PRD.md D13). */
describe('the renderers of a code', () => {
  const component = (name: string, part: 'columnComponent' | 'editComponent'): Type<unknown> => codeRenderers.find((r) => r.name === name)![part]!;
  const changed = vi.fn();

  async function show(name: string, part: 'columnComponent' | 'editComponent', inputs: Record<string, unknown>): Promise<ComponentFixture<unknown>> {
    const fixture = TestBed.createComponent(component(name, part));
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const textOf = (fixture: ComponentFixture<unknown>): string => (fixture.nativeElement as HTMLElement).textContent!.trim();

  beforeEach(() => {
    changed.mockReset();
    TestBed.resetTestingModule();
    const entries = (keys: string[]) => signal(keys.map((key) => ({ key })));
    TestBed.configureTestingModule({
      providers: [
        { provide: SparkLanguageService, useValue: { t: (key: string) => key, translations: signal({}), currentLang: signal('en') } },
        { provide: StyleLibraryService, useValue: { refresh: async () => undefined, symbols: entries(['Starter$Tree', 'Office$Well']), lineStyles: entries(['Starter$Fence']) } },
      ],
    });
  });

  it("shows a colour with its value, and nothing for the layer's", async () => {
    const shown = await show('mercator-color', 'columnComponent', { value: '#00ff00' });
    expect(textOf(shown)).toBe('#00ff00');
    const swatch = (shown.nativeElement as HTMLElement).querySelector<HTMLElement>('.swatch')!;
    expect([swatch.style.backgroundColor, swatch.title]).toEqual(['rgb(0, 255, 0)', '#00ff00']);
    // A list's columns need the room: there the value is only the swatch's title.
    expect(textOf(await show('mercator-color', 'columnComponent', { value: '#00ff00', column: { name: 'Color' } }))).toBe('');
    expect(textOf(await show('mercator-color', 'columnComponent', { value: null }))).toBe('');
  });

  it('shows an item by its own name, and its style drawing in the title', async () => {
    const shown = await show('mercator-style-item', 'columnComponent', { value: 'Starter$Tree' });
    expect(textOf(shown)).toBe('Tree');
    expect((shown.nativeElement as HTMLElement).querySelector('span')!.title).toBe('Starter');
    // A linetype of the program: its text in the pickers, and the record's name in the title. An unknown one stays as it is.
    const own = await show('mercator-style-item', 'columnComponent', { value: 'ISO02W100' });
    await vi.waitFor(() => {
      own.detectChanges();
      expect([textOf(own), (own.nativeElement as HTMLElement).querySelector('span')!.title]).toEqual(['app.linetypeDashed', 'ISO02W100']);
    });
    expect(textOf(await show('mercator-style-item', 'columnComponent', { value: 'DASHED' }))).toBe('DASHED');
  });

  it("switches a colour between the layer's and its own, and comes back to the last one", async () => {
    const fixture = await show('mercator-color', 'editComponent', { value: '#00ff00', valueChange: changed });
    const edit = fixture.componentInstance as { own(own: boolean): void; choose(color: string): void };
    const [picker] = await fixture.getDeferBlocks();
    await picker.render(DeferBlockState.Complete);
    expect((fixture.nativeElement as HTMLElement).querySelector('app-true-color-renderer')).not.toBeNull();

    edit.own(false);
    edit.own(true);
    edit.choose('#0000ff');
    expect(changed.mock.calls.map(([value]) => value)).toEqual([null, '#00ff00', '#0000ff']);
  });

  const optionsOf = (fixture: ComponentFixture<unknown>): string[] => [...(fixture.nativeElement as HTMLElement).querySelectorAll('option')].map((o) => o.textContent!.trim());

  it('offers the symbols of the style drawings, and keeps one that is not there', async () => {
    const fixture = await show('mercator-style-item', 'editComponent', { value: 'Gone$Flag', options: { kind: 'symbol' }, valueChange: changed });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(optionsOf(fixture)).toEqual(['app.codeStyleNone', 'Gone › Flag (app.codeStyleMissing)', 'Starter › Tree', 'Office › Well']);
    });

    const edit = fixture.componentInstance as { choose(key: string): void };
    edit.choose('Office$Well');
    edit.choose('');
    expect(changed.mock.calls.map(([value]) => value)).toEqual(['Office$Well', null]);
  });

  it("offers the program's linetypes before the line styles", async () => {
    const fixture = await show('mercator-style-item', 'editComponent', { value: 'ISO02W100', options: { kind: 'lineStyle' } });
    await vi.waitFor(() => {
      fixture.detectChanges();
      const options = optionsOf(fixture);
      expect(options.at(-1)).toBe('Starter › Fence');
      expect(options.some((option) => option.endsWith('(Continuous)'))).toBe(true);
      expect(options.some((option) => option.includes('codeStyleMissing'))).toBe(false);
    });
  });
});
