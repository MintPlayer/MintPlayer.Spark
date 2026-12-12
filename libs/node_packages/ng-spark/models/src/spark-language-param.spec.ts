import { describe, expect, it } from 'vitest';

import { isSparkLanguageTag, SPARK_LANGUAGE_QUERY_PARAM, SPARK_LANGUAGE_TAG_MAX_LENGTH } from './spark-language-param';

describe('SPARK_LANGUAGE_QUERY_PARAM (#604)', () => {
  it('is the name the server reads (SparkPrerenderingService.LanguageQueryName)', () => {
    expect(SPARK_LANGUAGE_QUERY_PARAM).toBe('lang');
  });
});

describe('isSparkLanguageTag (#721 Dec13)', () => {
  it('accepts a language tag', () => {
    for (const tag of ['nl', 'en', 'NL', 'fil', 'en-GB', 'zh-Hant-TW', 'de-CH-1996', 'en-x-a'])
      expect(isSparkLanguageTag(tag)).toBe(true);
  });

  it(`accepts at most ${SPARK_LANGUAGE_TAG_MAX_LENGTH} characters`, () => {
    const longest = 'en-aaaaaaaa-bbbbbbbb-cccccccc-dddd';
    expect(longest.length).toBe(SPARK_LANGUAGE_TAG_MAX_LENGTH - 1);
    expect(isSparkLanguageTag(longest + 'd')).toBe(true);
    expect(isSparkLanguageTag(longest + 'dd')).toBe(false);
  });

  it('refuses anything else', () => {
    for (const value of [null, undefined, '', 'n', 'abcd', 'n1', 'nl-', '-nl', 'nl--be', 'nl_BE', 'nl be', 'nl;x', 'nl-abcdefghi', '//x', 'nl\n'])
      expect(isSparkLanguageTag(value)).toBe(false);
  });
});
