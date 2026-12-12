import { describe, expect, it } from 'vitest';
import { type CommandSuggestion, keepsKeys, optionsFor, typesItself } from './command-line.component';

describe('keepsKeys (tool windows PRD D16)', () => {
  it('holds in a window being customized and in a bar’s menu, where no letter is typed into the command line either', () => {
    document.body.innerHTML = '<div data-own-keys><button>a</button></div><div class="button-bar-panel"><p>b</p></div><button id="c">c</button><input id="d">';
    const [customizing, menu, other, field] = ['[data-own-keys] button', '.button-bar-panel p', '#c', '#d'].map((selector) => document.querySelector(selector));
    expect([customizing, menu, other, field, document, null].map(keepsKeys)).toEqual([true, true, false, false, false, false]);
    expect([customizing, menu, other, field, document, null].map(typesItself)).toEqual([true, true, false, true, false, false]);
  });
});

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
