import { describe, expect, it } from 'vitest';
import { type CommandSuggestion, optionsFor } from './command-line.component';

describe('the command line\'s options (point-on-shape PRD D16)', () => {
  const options: readonly CommandSuggestion[] = [
    { value: 'U', label: 'Undo', hint: 'U' },
    { value: 'C', label: 'Close', hint: 'C' },
    { value: '/2', label: 'Division 1/2', hint: '/2', typedOnly: true },
    { value: '/3', label: 'Division 1/3', hint: '/3', typedOnly: true },
  ];

  it('with nothing typed, lists the options but not the typed-only dividers', () => {
    expect(optionsFor(options, ' ').map((o) => o.value)).toEqual(['U', 'C']);
  });

  it('a typed slash lists the dividers', () => {
    expect(optionsFor(options, '/').map((o) => o.value)).toEqual(['/2', '/3']);
  });

  it('a typed letter matches an option by its hint or its label', () => {
    expect(optionsFor(options, 'cl').map((o) => o.value)).toEqual(['C']);
  });
});
