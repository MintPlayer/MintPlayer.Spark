import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError, type Observable } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomizePanelComponent } from './customize-panel.component';
import { toolSetOf } from './tool-presets';
import { ToolSetService } from './tool-set.service';
import { MAX_OWN_WINDOWS, withNewWindow, withoutWindow } from './tool-tree';

/** The Customize window (docs/mercator_tool_customization_PRD.md D18). */
describe('CustomizePanelComponent', () => {
  let stored: Record<string, unknown>;
  const http = {
    get: vi.fn((): Observable<unknown> => of(stored)),
    put: vi.fn((_url: string, body: Record<string, unknown>): Observable<unknown> => {
      stored = { ...stored, ...body };
      return of(stored);
    }),
  };
  let fixture: ComponentFixture<CustomizePanelComponent>;
  let tools: ToolSetService;

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 2; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      // What follows a save is a few promises later, which nothing reports as pending.
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  const find = (selector: string): HTMLElement | null => (fixture.nativeElement as HTMLElement).querySelector(selector);
  const click = async (selector: string): Promise<void> => {
    find(selector)!.click();
    await settle();
  };
  const choose = (set: string): Promise<void> => click(`[data-tool-set="${set}"] input`);
  const names = (): string[] => tools.tree().map((window) => window.id);

  const mount = async (): Promise<void> => {
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: SparkAuthService, useValue: { user: signal({ isAuthenticated: true, userName: 'ann' }), settled: signal(true) } },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
      ],
    });
    tools = TestBed.inject(ToolSetService);
    fixture = TestBed.createComponent(CustomizePanelComponent);
    fixture.componentRef.setInput('open', new Set(['draw']));
    await settle();
  };

  beforeEach(() => {
    stored = { shortcutPreset: 'pythagoras', shortcutChanges: [], toolPreset: 'all', toolChanges: [] };
    http.put.mockClear();
  });

  it('takes a set at once without changes, and offers the keyboard preset of its name (D20, D24)', async () => {
    await mount();
    await choose('autocad');
    expect(find('[data-tool-set-question]')).toBeNull();
    expect(stored).toMatchObject({ toolPreset: 'autocad', toolChanges: [], shortcutPreset: 'pythagoras' });
    await click('[data-tool-set-offer-yes]');
    expect(stored).toMatchObject({ toolPreset: 'autocad', shortcutPreset: 'autocad', shortcutChanges: [] });
    expect(find('[data-tool-set-offer]')).toBeNull();
  });

  it('offers nothing when the keys are that preset’s already, or the user changed them', async () => {
    stored = { ...stored, shortcutPreset: 'autocad', shortcutChanges: [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' }] };
    await mount();
    await choose('autocad');
    expect(find('[data-tool-set-offer]')).toBeNull();
    await choose('pythagoras');
    expect(tools.set()).toBe('pythagoras');
    expect(find('[data-tool-set-offer]')).toBeNull();
  });

  it('asks first when changes would go, and Cancel leaves everything (SC3)', async () => {
    await mount();
    tools.change(withoutWindow(tools.tree(), 'annotate'));
    await settle();
    await choose('autocad');
    expect(find('[data-tool-set-question]')).not.toBeNull();
    await click('[data-tool-set-cancel]');
    expect(tools.set()).toBe('all');
    expect(names()).not.toContain('annotate');
    expect((find('[data-tool-set="all"] input') as HTMLInputElement).checked).toBe(true);

    await choose('autocad');
    await click('[data-tool-set-confirm]');
    expect(tools.set()).toBe('autocad');
    expect(names()).toContain('annotate');
  });

  it('puts everything back with Reset all, after the same question (SC9)', async () => {
    await mount();
    expect((find('[data-customize-reset-all]') as HTMLButtonElement).disabled).toBe(true);
    tools.change(withoutWindow(tools.tree(), 'annotate'));
    await settle();
    await click('[data-customize-reset-all]');
    await click('[data-tool-set-confirm]');
    expect(tools.tree()).toEqual(toolSetOf('all').tree);
    expect(find('[data-tool-set-offer]')).toBeNull();
  });

  it('makes a window, which can be named at once', async () => {
    await mount();
    await click('[data-customize-new]');
    const field = find('[data-customize-name]') as HTMLInputElement;
    expect(field.value).toBe('app.toolsMine');
    field.value = 'Daily';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(tools.tree().at(-1)!.data.name).toBe('Daily');
    expect(find('[data-customize-name]')).toBeNull();
  });

  it('keeps a window’s name on Escape', async () => {
    await mount();
    await click('[data-customize-window="draw"] [data-customize-rename]');
    const field = find('[data-customize-name]') as HTMLInputElement;
    field.value = 'Something else';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(tools.changed()).toBe(false);
  });

  it('asks before a window with tools goes, and not for an empty one', async () => {
    await mount();
    await click('[data-customize-window="draw"] [data-customize-remove]');
    expect(names()).toContain('draw');
    await click('[data-customize-remove-cancel]');
    expect(find('[data-customize-remove-question]')).toBeNull();
    await click('[data-customize-window="draw"] [data-customize-remove]');
    await click('[data-customize-remove-confirm]');
    expect(names()).not.toContain('draw');

    const { tree, pane } = withNewWindow(tools.tree(), 'Mine', 'Tools');
    tools.change(tree);
    await settle();
    await click(`[data-customize-window="${pane}"] [data-customize-remove]`);
    expect(names()).not.toContain(pane);
  });

  it('stops at the most windows the server takes (D13)', async () => {
    await mount();
    let tree = tools.tree();
    for (let i = 0; i < MAX_OWN_WINDOWS; i++) tree = withNewWindow(tree, `Mine ${i}`, 'Tools').tree;
    tools.change(tree);
    await settle();
    expect((find('[data-customize-new]') as HTMLButtonElement).disabled).toBe(true);
    expect(find('[data-customize-full]')).not.toBeNull();
  });

  it('says when a save failed, and tries again when asked (D19)', async () => {
    await mount();
    http.put.mockReturnValueOnce(throwError(() => new Error('500')));
    tools.change(withoutWindow(tools.tree(), 'annotate'));
    await tools.flush();
    await settle();
    expect(find('[data-tools-save-failed]')).not.toBeNull();
    await click('[data-tools-save-retry]');
    expect(find('[data-tools-save-failed]')).toBeNull();
    expect((stored['toolChanges'] as unknown[]).length).toBe(1);
  });

  it('lists the windows there are, and none of the set’s spare ones (command UI PRD D61)', async () => {
    await mount();
    const listed = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-customize-window]')].map((row) => row.getAttribute('data-customize-window'));
    expect(listed()).toEqual(['draw']);
    expect(names()).toContain('annotate');
    await choose('autocad');
    expect(listed()).toEqual(['draw', 'modify']);
  });

  it('asks its owner to show, to hide and to bring a window to the front', async () => {
    stored = { ...stored, toolPreset: 'autocad' };
    await mount();
    const asked: string[] = [];
    fixture.componentInstance.toggled.subscribe((pane) => asked.push(`toggle ${pane}`));
    fixture.componentInstance.shown.subscribe((pane) => asked.push(`show ${pane}`));
    fixture.componentInstance.done.subscribe(() => asked.push('done'));
    expect(find('[data-customize-window="draw"] [data-customize-show]')!.getAttribute('aria-pressed')).toBe('true');
    expect(find('[data-customize-window="modify"] [data-customize-show]')!.getAttribute('aria-pressed')).toBe('false');
    await click('[data-customize-window="modify"] [data-customize-show]');
    await click('[data-customize-window="draw"] [data-customize-front]');
    await click('[data-customize-done]');
    expect(asked).toEqual(['toggle modify', 'show draw', 'done']);
  });
});
