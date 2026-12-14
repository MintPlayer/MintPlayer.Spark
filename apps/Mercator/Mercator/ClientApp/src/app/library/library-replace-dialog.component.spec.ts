import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryChoice, LibraryQuestion } from '../import/library-replace';
import { LibraryReplaceDialogComponent } from './library-replace-dialog.component';

// The question an upload of a library asks when its library is already there (docs/mercator_library_update_PRD.md D8, Q1, Q2).

const TEXTS: Record<string, string> = {
  'app.uploadReplaceLeadOne': 'One: {0}',
  'app.uploadReplaceLeadMany': 'Many: {0}',
  'app.uploadReplaceDuplicates': 'Newest of: {0}',
  'app.uploadReplaceRemove': 'Remove {0}',
  'app.uploadReplaceRemoveOne': 'Remove one',
};

const question = (libraries: LibraryQuestion['libraries']): LibraryQuestion => ({ file: 'trees.lib', libraries });
const library = (name: string, absent: string[] = [], duplicates = false) => ({ key: `k-${name}`, name, absent, duplicates });

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
  fixture.detectChanges();
}

// A modal renders at the end of the body.
const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-${mark}]`);

async function asked(libraries: LibraryQuestion['libraries']): Promise<{ fixture: ComponentFixture<LibraryReplaceDialogComponent>; answers: LibraryChoice[] }> {
  const fixture = TestBed.createComponent(LibraryReplaceDialogComponent);
  const answers: LibraryChoice[] = [];
  fixture.componentInstance.answered.subscribe((choice) => answers.push(choice));
  fixture.componentRef.setInput('question', question(libraries));
  await settle(fixture);
  return { fixture, answers };
}

beforeEach(() => {
  // jsdom has neither of them.
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
  TestBed.configureTestingModule({
    providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => TEXTS[key] ?? key } }],
  });
});

describe('LibraryReplaceDialogComponent', () => {
  it('names the library about to be replaced, and offers no removal when the file lacks nothing', async () => {
    const { fixture, answers } = await asked([library('Trees')]);

    expect(find('library-replace')!.textContent).toContain('One: Trees');
    expect(find('library-replace-remove')).toBeNull();
    find<HTMLButtonElement>('library-replace-replace')!.click();
    await settle(fixture);

    expect(answers).toEqual([{ action: 'replace', remove: false }]);
  });

  it('names every library, says which of equal names is taken, and lists what the file lacks behind a tick that is off', async () => {
    const { fixture, answers } = await asked([library('Trees', ['Elm', 'Oak'], true), library('Wells', ['Pump'])]);

    const text = find('library-replace')!.textContent!;
    expect(text).toContain('Many: Trees, Wells');
    expect(text).toContain('Newest of: Trees');
    expect(find('library-replace-remove')!.textContent).toContain('Remove 3');
    expect(find('library-replace-absent')!.textContent).toContain('Elm, Oak');
    expect(find('library-replace-absent')!.textContent).toContain('Pump');

    find<HTMLButtonElement>('library-replace-replace')!.click();
    await settle(fixture);
    expect(answers).toEqual([{ action: 'replace', remove: false }]);
  });

  it('removes them when the tick is on', async () => {
    const { fixture, answers } = await asked([library('Trees', ['Elm'])]);
    expect(find('library-replace-remove')!.textContent).toContain('Remove one');

    find('library-replace-remove')!.querySelector<HTMLInputElement>('input')!.click();
    await settle(fixture);
    find<HTMLButtonElement>('library-replace-replace')!.click();
    await settle(fixture);

    expect(answers).toEqual([{ action: 'replace', remove: true }]);
  });

  it('answers Keep both', async () => {
    const { fixture, answers } = await asked([library('Trees')]);
    find<HTMLButtonElement>('library-replace-both')!.click();
    await settle(fixture);
    expect(answers).toEqual([{ action: 'both' }]);
  });

  it('answers Cancel', async () => {
    const { fixture, answers } = await asked([library('Trees')]);
    find<HTMLButtonElement>('library-replace-cancel')!.click();
    await settle(fixture);
    expect(answers).toEqual([{ action: 'cancel' }]);
  });
});
