/**
 * The DOM event a `#fragment` link's scroller fires on the section it is about to scroll to (#721,
 * `docs/section_fragment_links_PRD.md` Part E). It bubbles, so the object page that drew the section opens the tab that
 * holds it before the scroll.
 */
export const SPARK_REVEAL_EVENT = 'spark-reveal';

/**
 * The attribute on the wrapper of a tab's content: the tab's id. A section's closest wrapper names the tab that holds it.
 */
export const SPARK_TAB_ATTRIBUTE = 'data-spark-tab';

/** The longest section id (#721 Dec12), `SparkSectionIds.MaxLength` on the server. */
export const SPARK_SECTION_ID_MAX_LENGTH = 64;

const SECTION_ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const RESERVED_SECTION_ID_PREFIXES = ['spark-', 'bs-'] as const;

/**
 * Whether `value` has the shape of a section id: the rule the server validates every id it serves against
 * (`SparkSectionIds` in `libs/spark/MintPlayer.Spark/Services`, Dec2 and Dec12; keep the two in sync). That is lower-case
 * kebab case (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`), not starting with `spark-` or `bs-`, at most
 * {@link SPARK_SECTION_ID_MAX_LENGTH} characters.
 *
 * It says nothing about whether a page has such a section. Its use is to tell a fragment that names a section from any
 * other fragment (a token, free text), e.g. on the sign-in hop (`signInReturnUrl`). Such a value is the same raw or
 * percent-encoded, so a raw URL fragment can be tested as it is.
 */
export function isSparkSectionId(value: string | null | undefined): value is string {
  return !!value
    && value.length <= SPARK_SECTION_ID_MAX_LENGTH
    && SECTION_ID_PATTERN.test(value)
    && !RESERVED_SECTION_ID_PREFIXES.some(prefix => value.startsWith(prefix));
}

/**
 * The tab holding the section a {@link SPARK_REVEAL_EVENT} came from, or null when it is not on a tab.
 *
 * With `within`, only a wrapper inside that element counts: a component's listener must not open a tab that belongs to
 * a page around it.
 */
export function sparkRevealedTab(event: Event, within?: Element): string | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const wrapper = target.closest(`[${SPARK_TAB_ATTRIBUTE}]`);
  if (!wrapper || (within && !within.contains(wrapper))) return null;
  return wrapper.getAttribute(SPARK_TAB_ATTRIBUTE);
}
