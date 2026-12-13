import { describe, expect, it } from 'vitest';
import { type CommandSuggestion, keepsKeys, optionsFor, typesItself } from './command-line.component';

describe('keepsKeys (tool windows PRD D16)', () => {
  it('holds in a window being customized and in a bar’s menu, where no letter is typed into the command line either', () => {
    document.body.innerHTML = '<div data-own-keys><button>a</button></div><div class="button-bar-panel"><p>b</p></div><button id="c">c</button><input id="d">';
    const [customizing, menu, other, field] = ['[data-own-keys] button', '.button-bar-panel p', '#c', '#d'].map((selector) => document.querySelector(selector));
    expect([customizing, menu, other, field, document, null].map((target) => keepsKeys(target))).toEqual([true, true, false, false, false, false]);
    expect([customizing, menu, other, field, document, null].map((target) => typesItself(target))).toEqual([true, true, false, true, false, false]);
  });

  it('lets a checkbox keep a space only, so that Ctrl+Z after a click on one undoes', () => {
    document.body.innerHTML = '<input type="checkbox">';
    const box = document.querySelector('input');
    expect([' ', 'z', 'Enter', ''].map((key) => typesItself(box, key))).toEqual([true, false, false, false]);
  });

  it('holds only for the keys a list names, and a letter is typed into the command line (surveying PRD D4)', () => {
    document.body.innerHTML = '<div data-own-keys="Enter Space"><button>a</button></div>';
    const row = document.querySelector('button');
    expect(['Enter', ' ', 'Delete', 'z', ''].map((key) => keepsKeys(row, key))).toEqual([true, true, false, false, false]);
    expect(typesItself(row)).toBe(false);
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
