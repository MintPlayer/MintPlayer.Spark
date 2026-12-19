/** How the worker names a board or an implementation in a message: one without a name of its own has the name that the page gives it, in its language. */
export const boardRef = (id: number): string => `{board ${id}}`;
export const implementationRef = (id: number): string => `{implementation ${id}}`;

/** " (Stacked)", put after what a message is about: two implementations can have the same names for their boards and connectors. Nothing for the only one. */
export const inImplementation = ({ implementations }: { readonly implementations: readonly unknown[] }, id: number): string => (implementations.length > 1 ? ` (${implementationRef(id)})` : '');

/** A message with the names in it. */
export const withRefs = (text: string, nameOf: (kind: 'board' | 'implementation', id: number) => string): string =>
  text.replace(/\{(board|implementation) (\d+)\}/g, (_, kind: 'board' | 'implementation', id: string) => nameOf(kind, Number(id)));
