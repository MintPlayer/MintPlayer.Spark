import { describe, expect, it } from 'vitest';
import { holdsTypedLine, TypeAhead } from './type-ahead';

describe('the type-ahead (PR #870)', () => {
  it('holds a line while the command waits on the page: between prompts, or at a request the page answers', () => {
    expect(holdsTypedLine({ done: false, request: null })).toBe(true);
    expect(holdsTypedLine({ done: false, request: { kind: 'dialog' } })).toBe(true);
  });

  it('gives a line to a prompt that is up, and to the page when no command runs or it ended', () => {
    for (const kind of ['point', 'distance', 'angle', 'count', 'choice', 'text', 'object', 'select']) {
      expect(holdsTypedLine({ done: false, request: { kind } })).toBe(false);
    }
    expect(holdsTypedLine(null)).toBe(false);
    expect(holdsTypedLine({ done: true, request: null })).toBe(false);
  });

  it('gives the lines back in the order they were typed, and drops them all on Escape', () => {
    const lines = new TypeAhead();
    lines.hold('10,20');
    lines.hold('');
    expect(lines.size).toBe(2);
    expect(lines.next()).toBe('10,20');
    expect(lines.next()).toBe('');
    expect(lines.next()).toBeUndefined();
    lines.hold('LINE');
    lines.clear();
    expect(lines.size).toBe(0);
  });

  it('gives the page no empty line left over: it answered the command, and would run the last command again', () => {
    const lines = new TypeAhead();
    lines.hold('');
    lines.hold(' ');
    lines.hold('LINE');
    lines.hold('');
    expect(lines.leftover()).toBe('LINE');
    expect(lines.leftover()).toBeUndefined();
    expect(lines.size).toBe(0);
  });
});
