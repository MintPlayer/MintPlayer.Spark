import { describe, expect, it } from 'vitest';
import { lambert72 } from './job-points';

// Where a Trimble job's GPS points land (docs/mercator_surveying_PRD.md D34). Invented places.

describe('lambert72', () => {
  it("has no place for a point while NGI's grid is not loaded: the conversion would be 10 to 30 cm off", () => {
    expect(lambert72(4.25, 50.8, 60)).toBeNull();
  });
});
