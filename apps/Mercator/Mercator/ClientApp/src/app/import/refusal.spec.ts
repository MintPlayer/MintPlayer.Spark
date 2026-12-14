import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { describeRefusal, refusalKey, refusalText } from './refusal';

/** A refusal in the user's language (docs/mercator_leftovers_PRD.md D19). */
describe('refusal', () => {
  const dutch: Record<string, string> = {
    'app.refusalQuotaFolders': 'Je hebt {0} mappen, het maximum is {1}.',
    'app.refusalFolderName': 'Op die plaats bestaat al een map met de naam "{0}".',
  };
  const say = (key: string, fallback?: string) => dutch[key] ?? fallback ?? key;

  it('names the text of a code as the server does', () => {
    expect(refusalKey('quota.drawings')).toBe('app.refusalQuotaDrawings');
    expect(refusalKey('codeLibrary.codeTwice')).toBe('app.refusalCodeLibraryCodeTwice');
    expect(refusalKey('move.sources')).toBe('app.refusalMoveSources');
  });

  it('fills the numbers and names of the server into the text of the language', () => {
    expect(refusalText({ code: 'quota.folders', args: [30, 30], message: 'English' }, say)).toBe('Je hebt 30 mappen, het maximum is 30.');
    expect(refusalText({ code: 'folder.name', args: ['Gent'], message: 'English' }, say)).toBe('Op die plaats bestaat al een map met de naam "Gent".');
  });

  it('falls back to the server\'s English when the page has no text for the code, and to the fallback when there is none', () => {
    expect(refusalText({ code: 'some.new', message: 'English' }, say)).toBe('English');
    expect(refusalText({ message: 'Only a message' }, say)).toBe('Only a message');
    expect(refusalText(null, say, 'The error')).toBe('The error');
  });

  it('reads the refusal of a failed request, of Mercator\'s API and of an upload session, and any other error', () => {
    expect(describeRefusal(new HttpErrorResponse({ status: 409, error: { code: 'quota.folders', args: [2, 2] } }), say)).toBe('Je hebt 2 mappen, het maximum is 2.');
    expect(describeRefusal(new HttpErrorResponse({ status: 413, error: { code: 'quota.storage', error: 'English from Files' } }), say)).toBe('English from Files');
    expect(describeRefusal(new Error('Broken'), say)).toBe('Broken');
  });
});
