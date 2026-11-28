import { isSafeReturnUrl, sanitizeReturnUrl, signInReturnUrl } from './return-url';

/**
 * R2-H9 — the shared returnUrl validator must accept only local in-app paths
 * and reject every external / protocol-relative / control-char shape. Keep
 * these assertions in lock-step with the framework-side
 * SanitizeReturnUrl in MintPlayer.Spark.Authorization.
 */
describe('sanitizeReturnUrl (R2-H9)', () => {
  describe('isSafeReturnUrl', () => {
    it('accepts in-app relative paths', () => {
      expect(isSafeReturnUrl('/')).toBe(true);
      expect(isSafeReturnUrl('/dashboard')).toBe(true);
      expect(isSafeReturnUrl('/items/123?tab=details')).toBe(true);
      expect(isSafeReturnUrl('/items/123#section')).toBe(true);
    });

    it('rejects null/undefined/empty', () => {
      expect(isSafeReturnUrl(null)).toBe(false);
      expect(isSafeReturnUrl(undefined)).toBe(false);
      expect(isSafeReturnUrl('')).toBe(false);
    });

    it('rejects protocol-relative URLs', () => {
      expect(isSafeReturnUrl('//attacker.test')).toBe(false);
      expect(isSafeReturnUrl('//attacker.test/phish')).toBe(false);
    });

    it('rejects backslash-confused-as-slash URLs', () => {
      expect(isSafeReturnUrl('/\\attacker.test')).toBe(false);
    });

    it('rejects absolute http(s) URLs', () => {
      expect(isSafeReturnUrl('https://attacker.test')).toBe(false);
      expect(isSafeReturnUrl('http://attacker.test')).toBe(false);
    });

    it('rejects javascript: URLs', () => {
      expect(isSafeReturnUrl('javascript:alert(1)')).toBe(false);
    });

    it('rejects values containing CR/LF (header-splitting defense)', () => {
      expect(isSafeReturnUrl('/path\r\nLocation: evil')).toBe(false);
      expect(isSafeReturnUrl('/path\nLocation: evil')).toBe(false);
      expect(isSafeReturnUrl('/path\rfoo')).toBe(false);
    });

    it('rejects paths that do not start with /', () => {
      expect(isSafeReturnUrl('dashboard')).toBe(false);
      expect(isSafeReturnUrl('./dashboard')).toBe(false);
      expect(isSafeReturnUrl('../dashboard')).toBe(false);
    });
  });

  describe('sanitizeReturnUrl', () => {
    it('returns the input when safe', () => {
      expect(sanitizeReturnUrl('/dashboard', '/')).toBe('/dashboard');
    });

    it('returns the default for every hostile shape', () => {
      const defaultUrl = '/login';
      expect(sanitizeReturnUrl('//attacker.test', defaultUrl)).toBe(defaultUrl);
      expect(sanitizeReturnUrl('https://attacker.test', defaultUrl)).toBe(defaultUrl);
      expect(sanitizeReturnUrl('javascript:alert(1)', defaultUrl)).toBe(defaultUrl);
      expect(sanitizeReturnUrl(null, defaultUrl)).toBe(defaultUrl);
      expect(sanitizeReturnUrl(undefined, defaultUrl)).toBe(defaultUrl);
      expect(sanitizeReturnUrl('', defaultUrl)).toBe(defaultUrl);
    });
  });
});

/**
 * R2-L4 and #721 Dec12: the returnUrl the 401 interceptor captures. The query string never survives; the fragment survives
 * only when it is a section id, so a link to a section still reaches it after signing in.
 */
describe('signInReturnUrl (R2-L4, #721)', () => {
  it('keeps the path', () => {
    expect(signInReturnUrl('/items/123', '/')).toBe('/items/123');
    expect(signInReturnUrl('/po/person/People%2F1', '/')).toBe('/po/person/People%2F1');
  });

  it('drops the query string', () => {
    expect(signInReturnUrl('/items/123?q=draft%20text&tab=2', '/')).toBe('/items/123');
  });

  it('keeps a fragment that is a section id', () => {
    expect(signInReturnUrl('/po/person/People%2F1#career', '/')).toBe('/po/person/People%2F1#career');
    expect(signInReturnUrl('/github/a/acme#account-repositories', '/')).toBe('/github/a/acme#account-repositories');
    expect(signInReturnUrl('/#career', '/')).toBe('/#career');
  });

  it('keeps the section and drops the query string when the URL has both', () => {
    expect(signInReturnUrl('/items/1?q=draft#career', '/')).toBe('/items/1#career');
  });

  it('drops every other fragment', () => {
    for (const fragment of ['access_token=secret', 'Draft%20text', 'Career', 'spark-main', 'a-b#c', 'career?x=1', '', 'a'.repeat(65)])
      expect(signInReturnUrl(`/items/1#${fragment}`, '/')).toBe('/items/1');
  });

  // #721 Dec13: the page's language survives the sign-in hop, whatever else the query string held.
  it('keeps ?lang, and only ?lang, of the query string', () => {
    expect(signInReturnUrl('/items/123?lang=nl', '/')).toBe('/items/123?lang=nl');
    expect(signInReturnUrl('/items/123?q=draft%20text&lang=nl&tab=2', '/')).toBe('/items/123?lang=nl');
    expect(signInReturnUrl('/items/1?q=draft&lang=en-GB#career', '/')).toBe('/items/1?lang=en-GB#career');
    expect(signInReturnUrl('/items/1?lang=nl#access_token=secret', '/')).toBe('/items/1?lang=nl');
    expect(signInReturnUrl('/items/1?lang=fr&lang=nl', '/')).toBe('/items/1?lang=fr');
  });

  it('drops a ?lang that is no language tag', () => {
    for (const lang of ['', 'n', 'draft%20text', 'nl%20x', 'nl;x', 'nl-', 'n1', 'nl--be', 'abcd', `nl-${'x'.repeat(9)}`, 'en-aaaaaaaa-bbbbbbbb-cccccccc-dddddddd', '%2F%2Fattacker.test'])
      expect(signInReturnUrl(`/items/1?lang=${lang}#career`, '/')).toBe('/items/1#career');
  });

  it('falls back to the default for an unsafe path, fragment and all (R2-H9)', () => {
    expect(signInReturnUrl('//attacker.test#career', '/home')).toBe('/home');
    expect(signInReturnUrl('//attacker.test?lang=nl', '/home')).toBe('/home');
    expect(signInReturnUrl('', '/home')).toBe('/home');
  });
});
