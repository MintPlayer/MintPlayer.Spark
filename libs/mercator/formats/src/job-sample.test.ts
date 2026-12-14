import { describe, expect, it } from 'vitest';
import { sampleSurvey } from './job-builder.testing';
import { openJob } from './job-points';

// The survey of Mercator's end-to-end test, kept with that test as base64: `vitest -u` writes it again when the builder changes.
const KEPT = '../../../../tests/MintPlayer.Spark.E2E.Tests/Mercator/Fixtures/survey.job.txt';

describe('the survey of the end-to-end test', () => {
  it('has a free station that is sure, and a point whose station is not', () => {
    const { job } = openJob(sampleSurvey()).job!.read(() => null);
    expect(job!.points.map(({ number, doubts }) => [number, doubts ?? []])).toEqual([['S1', []], ['S1', []], ['B1', []], ['B2', []], ['P1', ['station']], ['F1', []], ['P9', []]]);
    // The first record of F1 has no coordinates, and the second one is placed: F1 is not left out (#840).
    expect(job!.without).toEqual([]);
    expect(job!.stations.map(({ name, kind }) => [name, kind])).toEqual([['S1', 'twoNails']]);
  });

  it('is the one that test uploads', async () => {
    await expect(btoa(String.fromCharCode(...sampleSurvey()))).toMatchFileSnapshot(KEPT);
  });
});
