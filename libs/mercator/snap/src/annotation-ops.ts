import type { Vec2 } from '@mintplayer/mercator-core';
import type { AttributeSpec } from './attributes';
import type { FieldContext } from './attribute-fields';
import type { InsertSpec, MakeBlockMode } from './block-plans';
import type { TitleBlockField } from './title-block';
import type { TextStyleOp } from './text-styles';

// What the block, attribute and text style commands ask the worker to do (annotation PRD D17, M2, M6), as `Modification`'s
// `block`, `attribute` and `textStyle` kinds. The worker applies each as one undoable command; the planners are in
// `block-plans.ts`, `attributes.ts`, `title-block.ts` and `text-styles.ts`.

/** A change of the drawing's blocks. The entities of the modification are what the op works on, where it says so. */
export type BlockOp =
  /** The selected entities become the block `name`, based at `base`; they stay, are replaced by an INSERT, or go. */
  | { readonly op: 'make'; readonly name: string; readonly base: Vec2; readonly mode: MakeBlockMode }
  /** A new INSERT of any block of the drawing, with its attributes' values. */
  | { readonly op: 'insert'; readonly name: string; readonly spec: InsertSpec }
  /** The block's base point; `keepLook` moves its shapes too, so that the drawing looks as it did. */
  | { readonly op: 'base'; readonly name: string; readonly base: Vec2; readonly keepLook: boolean }
  | { readonly op: 'rename'; readonly name: string; readonly to: string }
  /** A block that nothing uses; the worker refuses one that an insert in any cell refers to. */
  | { readonly op: 'remove'; readonly name: string }
  /** The selected sheet's drawing becomes the block `name` of a title block (D11): the ticked texts are its attributes. */
  | { readonly op: 'titleBlock'; readonly name: string; readonly base: Vec2; readonly fields: readonly TitleBlockField[]; readonly mode: MakeBlockMode };

/** A change of attributes. */
export type AttributeOp =
  /** A new ATTDEF in the current space, or in the block being edited. */
  | { readonly op: 'define'; readonly spec: AttributeSpec }
  /** The selected ATTDEFs take these changes (`changeAttributeDefinition`). */
  | { readonly op: 'change'; readonly changes: Partial<AttributeSpec> }
  /** Every insert of the block takes its definitions' changes (ATTSYNC), values kept; with no name, the block of the one selected insert. */
  | { readonly op: 'sync'; readonly block: string | null }
  /** The selected inserts get these values, by tag, all at once. */
  | { readonly op: 'fill'; readonly values: Readonly<Record<string, string>> }
  /** The attributes that fill themselves in, of the selected inserts (or of every insert of the sheet when none), take the context's values. */
  | { readonly op: 'updateFields'; readonly context: FieldContext };

export type AnnotationChange =
  | { readonly kind: 'block'; readonly op: BlockOp }
  | { readonly kind: 'attribute'; readonly op: AttributeOp }
  /** One command for all the ops of a text style dialog. */
  | { readonly kind: 'textStyle'; readonly ops: readonly TextStyleOp[] };
