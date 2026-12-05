import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ShortcutsComponent from './shortcuts.component';

/** The page on the keymap engine (PRD §4.7): rows, the recorder, the clash prompt and the diff that is saved. */
describe('ShortcutsComponent', () => {
  let stored: { shortcutPreset: string; shortcutChanges: unknown[] };
  const http = {
    get: vi.fn(() => of(stored)),
    put: vi.fn((_url: string, body: { shortcutPreset: string; shortcutChanges: unknown[] }) => {
      stored = body;
      return of(stored);
    }),
  };

  const mount = async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: HttpClient, useValue: http },
        { provide: SPARK_AUTH_STATE, useValue: signal({ isAuthenticated: true }) },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
      ],
    });
    const fixture = TestBed.createComponent(ShortcutsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };
  const row = (root: HTMLElement, command: string): HTMLElement => root.querySelector(`[data-shortcut-row="${command}"]`) as HTMLElement;
  const click = async (fixture: { detectChanges(): void; whenStable(): Promise<void> }, element: Element | null): Promise<void> => {
    (element as HTMLElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const press = async (fixture: { detectChanges(): void; whenStable(): Promise<void> }, init: KeyboardEventInit & { key: string; code: string }): Promise<void> => {
    document.querySelector('[data-shortcut-recorder]')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(() => {
    stored = { shortcutPreset: 'autocad', shortcutChanges: [] };
    http.put.mockClear();
  });

  it('lists the commands by group, with the preset in use', async () => {
    const fixture = await mount();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-shortcuts-preset]')!.getAttribute('data-preset')).toBe('autocad');
    expect(root.querySelector('[data-shortcuts-group="modify"]')).not.toBeNull();
    expect(row(root, 'move')).not.toBeNull();
  });

  it('records a key into a row and saves it as a diff over the preset', async () => {
    const fixture = await mount();
    const root = fixture.nativeElement as HTMLElement;
    const save = root.querySelector('[data-shortcuts-save]') as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    await click(fixture, row(root, 'move').querySelector('[data-shortcut-add-key]'));
    await press(fixture, { key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true });
    expect(row(root, 'move').querySelector('[data-shortcut-key][data-value="Mod+Shift+M"]')).not.toBeNull();
    expect(row(root, 'move').getAttribute('data-changed')).toBe('true');

    await click(fixture, save);
    expect(http.put).toHaveBeenCalledWith('/api/mercator/settings', {
      shortcutPreset: 'autocad',
      shortcutChanges: [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' }],
    });
  });

  it('shows who holds a key already, and Replace moves it', async () => {
    const fixture = await mount();
    const root = fixture.nativeElement as HTMLElement;
    const holder = [...root.querySelectorAll('[data-shortcut-row]')].find((r) => r.querySelector('[data-shortcut-key][data-value="Mod+Z"]'))!;
    const other = row(root, 'move');

    await click(fixture, other.querySelector('[data-shortcut-add-key]'));
    await press(fixture, { key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(root.querySelector('[data-shortcut-clash]')).not.toBeNull();
    expect(other.querySelector('[data-shortcut-key][data-value="Mod+Z"]')).toBeNull();

    await click(fixture, root.querySelector('[data-shortcut-replace]'));
    expect(root.querySelector('[data-shortcut-clash]')).toBeNull();
    expect(other.querySelector('[data-shortcut-key][data-value="Mod+Z"]')).not.toBeNull();
    expect(holder.querySelector('[data-shortcut-key][data-value="Mod+Z"]')).toBeNull();
  });

  it('refuses a key the browser keeps, and Escape cancels the recorder', async () => {
    const fixture = await mount();
    const root = fixture.nativeElement as HTMLElement;
    await click(fixture, row(root, 'move').querySelector('[data-shortcut-add-key]'));
    await press(fixture, { key: 'w', code: 'KeyW', ctrlKey: true });
    expect(root.querySelector('[data-shortcut-refused]')).not.toBeNull();
    await press(fixture, { key: 'Escape', code: 'Escape' });
    expect(root.querySelector('[data-shortcut-recorder]')).toBeNull();
    expect(root.querySelector('[data-shortcut-refused]')).toBeNull();
  });

  it('binds a double click through the pad', async () => {
    const fixture = await mount();
    const root = fixture.nativeElement as HTMLElement;
    await click(fixture, row(root, 'zoomExtents').querySelector('[data-shortcut-add-gesture]'));
    root.querySelector('[data-shortcut-gesture-pad]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, altKey: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(row(root, 'zoomExtents').querySelector('[data-shortcut-gesture][data-value="Alt+DoubleClick"]')).not.toBeNull();
  });

  it('filters the rows by name, alias or key', async () => {
    const fixture = await mount();
    const root = fixture.nativeElement as HTMLElement;
    const search = root.querySelector('[data-shortcuts-search]') as HTMLInputElement;
    search.value = 'zoomExtents';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-shortcut-row]')).toHaveLength(1);
    search.value = 'nothing like this';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.querySelector('[data-shortcuts-empty]')).not.toBeNull();
  });
});
