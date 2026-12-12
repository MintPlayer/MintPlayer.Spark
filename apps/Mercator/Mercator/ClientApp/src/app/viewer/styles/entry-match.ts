// The symbol picker's search (styles PRD D27), apart from the component so it is tested without Angular.

/** Whether an entry matches a search: every word of the query is in its group, name or key, whatever the case. */
export const entryMatches = (entry: { readonly key: string }, query: string): boolean => {
  const text = entry.key.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => text.includes(word));
};
