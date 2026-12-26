import type { MakerRow } from './pcb-makers.service';

/** "Myself" in a list of makers, while the user did not say yet what they can do. */
export const MYSELF = 'myself';

/**
 * The makers to choose from (docs/mercator_pcb_capabilities_PRD.md C-D7): the user first, for who is signed in, then the others as the list has them.
 * `also` is a maker that a board has and the list has no more.
 */
export function makerChoices(list: readonly MakerRow[], myself: string | null, also: MakerRow | null = null): readonly MakerRow[] {
  const own = list.find(({ id }) => id === myself);
  const others = list.filter((row) => row !== own);
  const gone = also === null || also.id === '' || list.some(({ id }) => id === also.id) ? [] : [also];
  return [...(myself === null ? [] : [own ?? { id: MYSELF, name: '' }]), ...gone, ...others];
}
