import type { Command } from '@mintplayer/mercator-cad';
import type { Modification, OrganiseChange, PatternPlan, PropertyChange, StyleChanges } from '@mintplayer/mercator-snap';
import { modelPrintScaleOf } from './print-scale';
import { applyStyleUses } from './styles-apply';
import { joined, type StylesHost } from './styles-host';
import { hasUses, type StyleUses } from './style-uses';

// A style change that names a linetype the drawing lacks (styles PRD D21): its LTYPE (a library line style also its `$LT`
// block) is added in the SAME command as the change, so one undo takes both back.

/** The modifications the worker's `modify` runs through the entity pipeline (not the organising ones, not a symbol op). */
export type EntityChange = Exclude<Modification, OrganiseChange | { readonly kind: 'symbol' }>;

/** The change, with the linetype names the drawing gave its copies, and what joins the command to it. */
export interface Styled<T extends { readonly kind: string }> {
  readonly change: T;
  /** The style drawings' patterns the change names (D34): a pattern lives inside a HATCH, so the change draws it. */
  readonly patterns: readonly PatternPlan[];
  /** The command with the new records first; unchanged when none were needed. */
  join(command: Command): Command;
  /** Takes the new records back out of the open document, when the change did nothing and the command is dropped. */
  revert(): void;
}

const RENAMED_KEYS: ReadonlySet<string> = new Set(['linetype', 'pattern']);

const renameList = (list: readonly PropertyChange[], names: ReadonlyMap<string, string>): PropertyChange[] =>
  list.map((change) => (RENAMED_KEYS.has(change.key) && typeof change.value === 'string' && names.has(change.value) ? { ...change, value: names.get(change.value)! } : change));

/** The change with each linetype it sets renamed as `names` says (a library key to the name its copy has). */
export function renameLinetypes<T extends { readonly kind: string }>(change: T, names: ReadonlyMap<string, string>): T {
  const own = change as unknown as { kind: string; changes?: readonly PropertyChange[] | StyleChanges };
  if (own.kind === 'properties' && Array.isArray(own.changes)) return { ...change, changes: renameList(own.changes as readonly PropertyChange[], names) };
  if (own.kind === 'style' && own.changes !== undefined && !Array.isArray(own.changes)) {
    const changes: Record<string, readonly PropertyChange[]> = {};
    for (const [target, list] of Object.entries(own.changes as StyleChanges)) if (list !== undefined) changes[target] = renameList(list, names);
    return { ...change, changes };
  }
  return change;
}

/**
 * Adds what the change needs and renames it. The new records are put into the open document at once, because the change
 * looks the linetype up there; `join` composes the command, `revert` takes them out again.
 */
export async function styledChange<T extends { readonly kind: string }>(host: StylesHost, name: string, change: T, uses: StyleUses | undefined): Promise<Styled<T>> {
  const none: Styled<T> = { change, patterns: [], join: (command) => command, revert: () => undefined };
  if (!hasUses(uses) || (change.kind !== 'properties' && change.kind !== 'style')) return none;
  const applied = applyStyleUses(host, name, uses, modelPrintScaleOf(host.view));
  if (applied.command.operations.length === 0) return { ...none, change: renameLinetypes(change, applied.names), patterns: applied.patterns };
  host.view.builder.apply(applied.command.operations);
  return {
    change: renameLinetypes(change, applied.names),
    patterns: applied.patterns,
    join: (command) => joined(applied.command, command),
    revert: () => host.view.builder.apply(applied.command.inverses),
  };
}
