import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PanelField, PointPanel } from '@mintplayer/mercator-snap';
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
    };
    return { session, calls };
  };

  const mount = async (panel: PointPanel, session: PanelSession) => {
    TestBed.configureTestingModule({
      providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }],
    });
    const fixture = TestBed.createComponent(DynamicInputComponent);
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('session', session);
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
});
