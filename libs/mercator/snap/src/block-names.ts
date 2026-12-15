import { layerNameRefusal, type LayerNameRefusal } from '@mintplayer/mercator-cad';

// Names of blocks (annotation PRD D17 for the commands, D32 of the main PRD for what a block is): checked as AutoCAD checks the
// name of a block, and the rule that a block never holds itself, neither directly nor through the blocks it holds.

/** Why a name cannot name a new block: the refusals of a layer's name, and the two names a block cannot have. */
export type BlockNameRefusal = LayerNameRefusal | 'anonymous' | 'reserved';

const RESERVED = ['*MODEL_SPACE', '*PAPER_SPACE'];

/**
 * The refusal a name earns, or null when it can name a new block (AutoCAD's rules: not empty, at most 255 characters, none of
 * `< > / \ " : ; ? * | , = \``, not the name of another block in any letter case). A name that starts with `*` is
 * an anonymous block's, and the two space blocks' names are taken, so neither is a user's. `existing` are the names the drawing has.
 */
export function blockNameRefusal(name: string, existing: Iterable<string>): BlockNameRefusal | null {
  const trimmed = name.trim();
  if (RESERVED.some((reserved) => trimmed.toUpperCase().startsWith(reserved))) return 'reserved';
  if (trimmed.startsWith('*')) return 'anonymous';
  return layerNameRefusal(trimmed, existing);
}

/** The translation key of a refusal, for the command line: `app.messageBlockName<Reason>` in the page. */
export const blockNameMessage = (refusal: BlockNameRefusal): string => `blockName${refusal.charAt(0).toUpperCase()}${refusal.slice(1)}`;

/** Which blocks a block holds: the names of the blocks its INSERTs refer to, once each. */
export type NestedBlocks = (name: string) => readonly string[];

/**
 * Whether `target` is `inner`, or holds it, however deep. Putting `inner` into `target` would then make a block hold itself, which
 * no program can draw. The walk keeps the blocks it has seen, so a drawing that is already wrong cannot make it run for ever.
 */
export function blockHolds(target: string, inner: string, nested: NestedBlocks): boolean {
  const wanted = inner.toUpperCase();
  const seen = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const name = stack.pop()!;
    const key = name.toUpperCase();
    if (key === wanted) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    stack.push(...nested(name));
  }
  return false;
}

/** Whether an INSERT of `block` may stand in `owner`, the block being edited (null: the model or a layout, where any may). */
export const mayInsert = (block: string, owner: string | null, nested: NestedBlocks): boolean => owner === null || !blockHolds(block, owner, nested);

/** The name the next copy of a block gets where its own is taken: `Name_2`, `Name_3`, ... */
export function uniqueBlockName(wanted: string, existing: Iterable<string>): string {
  const taken = new Set([...existing].map((name) => name.toUpperCase()));
  let name = wanted;
  for (let n = 2; taken.has(name.toUpperCase()); n++) name = `${wanted}_${n}`;
  return name;
}
