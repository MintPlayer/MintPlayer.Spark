/**
 * The query parameter that names a page's language (#604): `?lang=nl`. The server reads the same name
 * (`SparkPrerenderingService.LanguageQueryName`).
 *
 * Every URL that Spark or an app rebuilds keeps it (#721 Dec13). `SparkUrlSerializer` adds it to router URLs only once the
 * culture has loaded, and the culture loads after the first navigation has started. So a redirect, a guard, a `returnUrl`
 * or an address-bar rewrite carries it itself: `sparkRedirect`, `sparkForward` and `sparkFallback`
 * (`@mintplayer/ng-spark/routes`) and `signInReturnUrl` (`@mintplayer/ng-spark/auth/models`) do.
 */
export const SPARK_LANGUAGE_QUERY_PARAM = 'lang';

/** The longest language tag {@link isSparkLanguageTag} accepts: the length RFC 5646 §4.4.1 asks every implementation to support. */
export const SPARK_LANGUAGE_TAG_MAX_LENGTH = 35;

/** A primary language of 2 or 3 letters, then subtags of 1 to 8 letters or digits (`nl`, `en-GB`, `zh-Hant-TW`). */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;

/**
 * Whether `value` has a language tag's shape, at most {@link SPARK_LANGUAGE_TAG_MAX_LENGTH} characters. It checks the
 * shape only: whether the app offers that language is `culture.json`'s business. A URL that is kept as a string uses it
 * to carry `?lang` and nothing a visitor typed (`signInReturnUrl`, security finding R2-L4).
 */
export function isSparkLanguageTag(value: string | null | undefined): value is string {
  return !!value && value.length <= SPARK_LANGUAGE_TAG_MAX_LENGTH && LANGUAGE_TAG.test(value);
}
