import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { HeightBox, PanelField, PointPanel } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicInputComponent, type PanelSession } from './dynamic-input.component';

/** The panel at the cursor (point-on-shape PRD D11, D17, D18), driven by a fake session. */
describe('DynamicInputComponent panel', () => {
  const panelOf = (over: Partial<PointPanel> = {}): PointPanel => ({
    held: true,
    point: [1, 2],
    near: [0, 0],
    far: [10, 0],
    fields: [
      { field: 'near', value: 4, enabled: true, typed: false },
      { field: 'far', value: 6, enabled: true, typed: false },
      { field: 'perpendicular', value: 0, enabled: false, typed: false },
    ],
    first: 'near',
    legs: [[], []],
    splits: false,
    ...over,
  });

  const fakeSession = () => {
    const calls: string[] = [];
    const session: PanelSession = {
      typePanel: vi.fn((field: PanelField, text: string) => {
        calls.push(`type ${field} ${text}`);
        return text !== 'bad';
      }),
      placeHeld: vi.fn((options?: { split?: boolean }) => {
        calls.push(options?.split === true ? 'place split' : 'place');
        return true;
      }),
      releaseHeld: vi.fn(() => {
        calls.push('release');
        return true;
      }),
      typeHeight: vi.fn((text: string) => {
        calls.push(`height ${text}`);
        return text !== 'bad';
      }),
      placeHeight: vi.fn(() => {
        calls.push('place height');
        return true;
      }),
    };
    return { session, calls };
  };

  const mount = async (panel: PointPanel | null, session: PanelSession, height: HeightBox | null = null) => {
    TestBed.configureTestingModule({
      providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }],
    });
    const fixture = TestBed.createComponent(DynamicInputComponent);
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('session', session);
    fixture.componentRef.setInput('height', height);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };
  const box = (root: HTMLElement, field: string) => root.querySelector(`[data-viewer-panel-field="${field}"]`) as HTMLInputElement;
  const key = (target: HTMLElement, init: KeyboardEventInit & { key: string }) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };

  beforeEach(() => TestBed.resetTestingModule());

  it('shows the live values to three decimals, D greyed where it is disabled', async () => {
    const { session } = fakeSession();
    const fixture = await mount(panelOf(), session);
    const root = fixture.nativeElement as HTMLElement;
    expect(box(root, 'near').value).toBe('4.000');
    expect(box(root, 'far').value).toBe('6.000');
    expect(box(root, 'perpendicular').disabled).toBe(true);
    expect(root.querySelector('[data-viewer-panel-letter="perpendicular"]')?.textContent?.trim()).toBe('D');
  });

  it('focuses the first box with its text selected once a point is held', async () => {
    const { session } = fakeSession();
    const fixture = await mount(panelOf(), session);
    const near = box(fixture.nativeElement, 'near');
    expect(document.activeElement).toBe(near);
    expect(near.selectionStart).toBe(0);
    expect(near.selectionEnd).toBe(near.value.length);
  });

  it('takes no focus while the cursor only hovers', async () => {
    const { session } = fakeSession();
    const fixture = await mount(panelOf({ held: false }), session);
    expect(document.activeElement).not.toBe(box(fixture.nativeElement, 'near'));
  });

  it('types through the session and marks a box whose text gives no point', async () => {
    const { session, calls } = fakeSession();
    const fixture = await mount(panelOf(), session);
    const near = box(fixture.nativeElement, 'near');
    near.value = '2,5';
    near.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(calls).toContain('type near 2,5');
    expect(near.getAttribute('aria-invalid')).toBe('false');
    near.value = 'bad';
    near.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(near.getAttribute('aria-invalid')).toBe('true');
  });

  it('places on Enter, and splits on Ctrl+Enter only where the prompt splits', async () => {
    const { session, calls } = fakeSession();
    const fixture = await mount(panelOf(), session);
    const near = box(fixture.nativeElement, 'near');
    expect(key(near, { key: 'Enter', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(calls).toEqual(['place']);
    key(near, { key: 'Enter' });
    expect(calls).toEqual(['place', 'place']);
    fixture.componentRef.setInput('panel', panelOf({ splits: true }));
    fixture.detectChanges();
    key(near, { key: 'Enter', ctrlKey: true });
    expect(calls.at(-1)).toBe('place split');
  });

  it('lets the point go on Escape and stops the key, so the command is not ended', async () => {
    const { session, calls } = fakeSession();
    const fixture = await mount(panelOf(), session);
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    key(box(fixture.nativeElement, 'near'), { key: 'Escape' });
    document.removeEventListener('keydown', seen);
    expect(calls).toEqual(['release']);
    expect(seen).not.toHaveBeenCalled();
  });

  it('moves between the enabled boxes with Tab and Shift+Tab, wrapping round', async () => {
    const { session } = fakeSession();
    const fixture = await mount(panelOf(), session);
    const root = fixture.nativeElement as HTMLElement;
    const near = box(root, 'near');
    expect(key(near, { key: 'Tab' }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(box(root, 'far'));
    key(box(root, 'far'), { key: 'Tab' });
    expect(document.activeElement).toBe(near);
    key(near, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(box(root, 'far'));
  });

  it('keeps Space a character in a box', async () => {
    const { session, calls } = fakeSession();
    const fixture = await mount(panelOf(), session);
    expect(key(box(fixture.nativeElement, 'near'), { key: ' ' }).defaultPrevented).toBe(false);
    expect(calls).toEqual([]);
  });

  it('shows OK, and Split only where the prompt splits', async () => {
    const { session, calls } = fakeSession();
    const fixture = await mount(panelOf({ splits: true }), session);
    const root = fixture.nativeElement as HTMLElement;
    (root.querySelector('[data-viewer-panel-split]') as HTMLElement).click();
    (root.querySelector('[data-viewer-panel-ok]') as HTMLElement).click();
    expect(calls).toEqual(['place split', 'place']);
    fixture.componentRef.setInput('panel', panelOf({ splits: false }));
    fixture.detectChanges();
    expect(root.querySelector('[data-viewer-panel-split]')).toBeNull();
  });

  // The Z box (docs/mercator_leftovers_PRD.md D29).
  describe('the height of the point', () => {
    const z = (root: HTMLElement) => root.querySelector('[data-viewer-dyn-height]') as HTMLInputElement;
    const type = (target: HTMLInputElement, text: string) => {
      target.value = text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const carried: HeightBox = { height: 12.5, typed: false, several: false };

    it('shows none where the prompt asks for no height', async () => {
      const fixture = await mount(null, fakeSession().session);
      expect(z(fixture.nativeElement)).toBeNull();
    });

    it('starts with the height the point gets, and follows it until one is typed', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(null, session, carried);
      const root = fixture.nativeElement as HTMLElement;
      expect(z(root).value).toBe('12.500');
      fixture.componentRef.setInput('height', { ...carried, height: 8 });
      fixture.detectChanges();
      expect(z(root).value).toBe('8.000');
      type(z(root), '9.2');
      fixture.componentRef.setInput('height', { height: 9.2, typed: true, several: false });
      fixture.detectChanges();
      expect(z(root).value).toBe('9.2');
      expect(calls).toEqual(['height 9.2']);
      // The next point: the box shows its height again.
      fixture.componentRef.setInput('height', { ...carried, height: 9.2 });
      fixture.detectChanges();
      expect(z(root).value).toBe('9.200');
    });

    it('is empty where there is no height, and says where it is chosen at the click', async () => {
      const fixture = await mount(null, fakeSession().session, { height: null, typed: false, several: true });
      expect(z(fixture.nativeElement).value).toBe('');
      expect(z(fixture.nativeElement).placeholder).toBe('app.dynHeightSeveral');
    });

    it('marks a text that is no height, and takes no Enter for it', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(null, session, carried);
      const root = fixture.nativeElement as HTMLElement;
      type(z(root), 'bad');
      fixture.detectChanges();
      expect(z(root).classList.contains('invalid')).toBe(true);
      key(z(root), { key: 'Enter' });
      expect(calls).toEqual(['height bad']);
      z(root).dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(z(root).value).toBe('12.500');
    });

    it('places a corner that stays where it is on Enter, with nothing else typed', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(null, session, carried);
      type(z(fixture.nativeElement), '3');
      key(z(fixture.nativeElement), { key: 'Enter' });
      expect(calls).toEqual(['height 3', 'place height']);
    });

    it('sends what the other boxes say on Enter, when they say something', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(null, session, carried);
      const sent: string[] = [];
      fixture.componentInstance.submitted.subscribe((line) => sent.push(line));
      type(fixture.nativeElement.querySelector('[data-viewer-dyn-value]'), '10,20');
      key(z(fixture.nativeElement), { key: 'Enter' });
      expect(sent).toEqual(['10,20']);
      expect(calls).toEqual([]);
    });

    it('places the held point on Enter, and Tab goes through Z too', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(panelOf(), session, carried);
      const root = fixture.nativeElement as HTMLElement;
      key(box(root, 'far'), { key: 'Tab' });
      expect(document.activeElement).toBe(z(root));
      key(z(root), { key: 'Tab' });
      expect(document.activeElement).toBe(box(root, 'near'));
      key(z(root), { key: 'Enter' });
      expect(calls).toEqual(['place']);
    });
  });

  /** A point held on a free spot (docs/mercator_point_confirmation_PRD.md D3, D12). */
  describe('coordinates', () => {
    const height: HeightBox = { height: null, typed: false, several: false };
    const free = (typed: readonly PanelField[] = [], over: Partial<PointPanel> = {}): PointPanel =>
      panelOf({
        fields: [
          { field: 'x', value: 1.5, enabled: true, typed: typed.includes('x') },
          { field: 'y', value: 2.5, enabled: true, typed: typed.includes('y') },
          { field: 'length', value: 3, enabled: true, typed: typed.includes('length') },
        ],
        first: 'x',
        free: true,
        turn: 1,
        ...over,
      });
    const type = (target: HTMLInputElement, text: string) => {
      target.value = text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const z = (root: HTMLElement) => root.querySelector('[data-viewer-dyn-height]') as HTMLInputElement;

    it('goes from a typed X to Y on Enter, its text selected, and places from Y', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(free(), session, height);
      const root = fixture.nativeElement as HTMLElement;
      expect(document.activeElement).toBe(box(root, 'x'));
      type(box(root, 'x'), '123');
      fixture.componentRef.setInput('panel', free(['x']));
      fixture.detectChanges();
      expect(key(box(root, 'x'), { key: 'Enter' }).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(box(root, 'y'));
      expect(box(root, 'y').selectionEnd).toBe(box(root, 'y').value.length);
      expect(calls).toEqual(['type x 123']);
      key(box(root, 'y'), { key: 'Enter' });
      expect(calls).toEqual(['type x 123', 'place']);
    });

    it('accepts the click on Enter with nothing typed', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(free(), session, height);
      key(box(fixture.nativeElement, 'x'), { key: 'Enter' });
      expect(calls).toEqual(['place']);
    });

    it('takes no Enter and no OK while a box holds no number', async () => {
      const { session, calls } = fakeSession();
      const fixture = await mount(free(), session, height);
      const root = fixture.nativeElement as HTMLElement;
      type(box(root, 'x'), 'bad');
      fixture.detectChanges();
      expect(box(root, 'x').getAttribute('aria-invalid')).toBe('true');
      key(box(root, 'x'), { key: 'Enter' });
      key(box(root, 'y'), { key: 'Enter' });
      (root.querySelector('[data-viewer-panel-ok]') as HTMLButtonElement).click();
      expect(calls).toEqual(['type x bad']);
    });

    it('goes through X, Y, Z and the length with Tab, and from Y to X where there is neither', async () => {
      const { session } = fakeSession();
      const fixture = await mount(free(), session, height);
      const root = fixture.nativeElement as HTMLElement;
      const order = [box(root, 'x'), box(root, 'y'), z(root), box(root, 'length'), box(root, 'x')];
      for (const [i, from] of order.slice(0, -1).entries()) {
        key(from, { key: 'Tab' });
        expect(document.activeElement).toBe(order[i + 1]);
      }
      fixture.componentRef.setInput('height', null);
      fixture.componentRef.setInput('panel', free([], { fields: free().fields.slice(0, 2) }));
      fixture.detectChanges();
      key(box(root, 'y'), { key: 'Tab' });
      expect(document.activeElement).toBe(box(root, 'x'));
    });

    it('shows Z once, last where there is no length', async () => {
      const { session } = fakeSession();
      const fixture = await mount(free([], { fields: free().fields.slice(0, 2) }), session, height);
      const root = fixture.nativeElement as HTMLElement;
      expect([...root.querySelectorAll('.panel-letter')].map((e) => e.textContent?.trim())).toEqual(['X', 'Y', 'Z']);
    });

    it('takes the focus back on a second click on the same spot, and for a digit typed outside a box', async () => {
      const { session } = fakeSession();
      const fixture = await mount(free(), session, height);
      const x = box(fixture.nativeElement, 'x');
      x.blur();
      fixture.componentRef.setInput('panel', free([], { turn: 2 }));
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.activeElement).toBe(x);
      x.blur();
      key(document.body, { key: '7' });
      expect(document.activeElement).toBe(x);
    });
  });
});
