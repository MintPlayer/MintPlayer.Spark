import { describe, expect, it } from 'vitest';

import { isSparkSectionId } from './spark-section-reveal';

/**
 * #721 Dec12: the client's test for "this fragment names a section", the same rule as the server's (`SparkSectionIds`,
 * Dec2, with its 64-character bound). The sign-in hop keeps only a fragment that passes it.
 */
describe('isSparkSectionId (#721)', () => {
  it.each(['career', 'account-repositories', 'step2-details', 'a', 'url-path', 'a'.repeat(64)])('accepts %s', id => {
    expect(isSparkSectionId(id)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['null', null],
    ['upper case', 'Career'],
    ['a leading digit', '2fa'],
    ['a leading hyphen', '-career'],
    ['a trailing hyphen', 'career-'],
    ['a double hyphen', 'pr--size'],
    ['an underscore', 'access_token'],
    ['an equals sign', 'access_token=secret'],
    ['an encoded space', 'Draft%20text'],
    ['a second hash', 'a-b#c'],
    ['the shell\'s prefix', 'spark-main'],
    ['the tab control\'s prefix', 'bs-tab-1'],
    ['more than 64 characters', 'a'.repeat(65)],
  ])('refuses %s', (_, id) => {
    expect(isSparkSectionId(id)).toBe(false);
  });
});
