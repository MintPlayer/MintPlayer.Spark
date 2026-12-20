import { describe, expect, it } from 'vitest';
import { NewestQuestion } from './newest-question';

// A form that asks faster than it is answered: only the newest question waits.

describe('NewestQuestion', () => {
  const made = (answers: Record<string, string | null>) => {
    const asked: string[] = [];
    let none = 0;
    const questions = new NewestQuestion<string, string>(async (question) => (asked.push(question), answers[question] ?? null), () => none++);
    return { questions, asked, none: () => none };
  };

  it('asks one at a time, and leaves out what came between', async () => {
    const { questions, asked } = made({ a: 'A', b: 'B', c: 'C' });
    const first = questions.put('a');
    expect(questions.busy()).toBe(true);
    void questions.put('b');
    void questions.put('c');
    await first;
    expect([asked, questions.answer(), questions.busy()]).toEqual([['a', 'c'], 'C', false]);
  });

  it('keeps the last answer when a question has none, and says so', async () => {
    const { questions, none } = made({ a: 'A' });
    await questions.put('a');
    await questions.put('x');
    expect([questions.answer(), none(), questions.busy()]).toEqual(['A', 1, false]);
  });

  it('takes the next question after one that failed', async () => {
    const questions = new NewestQuestion<string, string>(async (question) => {
      if (question === 'bad') throw new Error('gone');
      return question;
    }, () => undefined);
    await expect(questions.put('bad')).rejects.toThrow('gone');
    expect(questions.busy()).toBe(false);
    await questions.put('good');
    expect(questions.answer()).toBe('good');
  });
});
