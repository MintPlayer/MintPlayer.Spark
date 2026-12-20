import { describe, expect, it } from 'vitest';
import { boardRef, implementationRef, inImplementation, withRefs } from './board-refs';

// The worker doesn't know the names the page gives to boards without one of their own, so a message refers to them (docs/mercator_multi_board_PRD.md D42).

describe('a board in a message', () => {
  const nameOf = (kind: 'board' | 'implementation', id: number): string => (kind === 'board' ? `Board ${id}` : `Implementation ${id}`);

  it('is named by the page, wherever it stands in the text', () => {
    expect(withRefs(`${boardRef(2)} and ${boardRef(13)} of ${implementationRef(4)}`, nameOf)).toBe('Board 2 and Board 13 of Implementation 4');
    expect(withRefs('Nothing {0} to {name}', nameOf)).toBe('Nothing {0} to {name}');
  });

  it('has its implementation beside it only when there are several', () => {
    expect(inImplementation({ implementations: [{}] }, 4)).toBe('');
    expect(withRefs(`J2${inImplementation({ implementations: [{}, {}] }, 4)}`, nameOf)).toBe('J2 (Implementation 4)');
  });
});
