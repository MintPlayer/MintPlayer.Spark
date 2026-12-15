import { ANNOT_APP } from '@mintplayer/mercator-annotate';
import { tableOptionsFromXData, tableOptionsToXData, TABLE_OPTIONS_KEY, type KeptTable } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { stamp } from './annotation-entities';
import { carrying, TABLE_ID, Work } from './apply-annotate';
import { sheetContextsOf } from './sheet-context';
import { annotateContext, remakeFollowers } from './worker-glue';

// A sheet copied with its north arrow and scale bar (sheets round, 2026-12-15): the copy's arrow and bar were made for the copied view. The
// copy has views of its own (new handles, the same scale and turn), so each arrow and bar is given the handle of the copy's view that stands
// where the original's did, and the ids that hold a handle follow it. Without this the copy would follow the other sheet's view, and a refresh
// would move it to the other sheet's scale.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const SHEET_SUFFIX = /@[0-9A-Fa-f]+$/;

/** The id a table of the copy takes: a handle at its end follows its view, a sheet at its end the copy. */
function copiedId(id: string, followed: { readonly from: string; readonly to: string } | null, sheet: string): string {
  if (followed !== null && id.endsWith(followed.from)) return id.slice(0, id.length - followed.from.length) + followed.to;
  return SHEET_SUFFIX.test(id) ? id.replace(SHEET_SUFFIX, `@${sheet}`) : id;
}

/**
 * The tables on the sheet `to` (just pasted from `from`) follow the views of `to`: the n-th view of `from` becomes the n-th view of `to`. One
 * command; the caller folds it into the copy's undo step. Does nothing when the two sheets have not the same number of views.
 */
export async function remapCopiedFollowers(host: StylesHost, request: ModifyRequest, from: string, to: string): Promise<void> {
  const sheets = await sheetContextsOf(host, from, false);
  const copies = await sheetContextsOf(host, to, false);
  const original = sheets.get(from)?.views ?? [];
  const made = copies.get(to)?.views ?? [];
  await followViews(host, request, to, new Map<string, string>(original.length === made.length ? original.map((view, i) => [view.handle, made[i].handle]) : []));
}

/**
 * A sheet made from a template (annotation PRD D24): the template's north arrow and scale bar followed the template's views, which are not
 * in this drawing. `views` are the handles the template's views had, in order (`TemplateView.handle`): the n-th becomes the n-th view of `to`.
 * Does nothing when the counts differ or a template view has no handle.
 *
 * They were made at the template's scale and turn, and the sheet's views have the ones asked for: so they are made again for them (D36). Without
 * that, a sheet at another scale than the template's had a scale bar with wrong lengths, and the check before plotting called both stale.
 */
export async function remapTemplateFollowers(host: StylesHost, request: ModifyRequest, to: string, views: readonly (string | undefined)[]): Promise<void> {
  const made = (await sheetContextsOf(host, to, false)).get(to)?.views ?? [];
  if (views.length !== made.length || views.some((handle) => handle === undefined)) return;
  const followers = await followViews(host, request, to, new Map<string, string>(views.map((handle, i) => [handle!, made[i].handle])));
  await remakeFollowers(host, request, to, followers);
}

/** The tables on the sheet `to` that follow a view in `mapped` follow the view it maps to; their ids follow too. Gives the ids of those that follow one. */
async function followViews(host: StylesHost, request: ModifyRequest, to: string, mapped: ReadonlyMap<string, string>): Promise<string[]> {
  const followers: string[] = [];
  const edited = new Set(host.view.builder.placesOf(to, null).map(({ handle }) => handle));
  const work = new Work(host, { ...request, owner: to }, await annotateContext(host, false, to));
  for (const { copy, values } of await carrying(host, TABLE_ID)) {
    const cell = host.view.saves.cellOf(copy.records[0][0]);
    if (!(typeof cell === 'string' ? cell.split(':')[0] === to : edited.has(copy.records[0][0]))) continue;
    const id = String(values.get(TABLE_ID));
    const text = values.get(TABLE_OPTIONS_KEY);
    const kept = tableOptionsFromXData(typeof text === 'string' ? text : undefined);
    if (kept === null) continue;
    let next: KeptTable = kept;
    let followed: { from: string; to: string } | null = null;
    if ((kept.kind === 'north' || kept.kind === 'scaleBar') && kept.followView !== null && mapped.has(kept.followView)) {
      followed = { from: kept.followView, to: mapped.get(kept.followView)! };
      next = { ...kept, followView: followed.to };
    }
    const newId = copiedId(id, followed, to);
    if (followed !== null) followers.push(newId);
    if (kept.kind === 'legend') next = { ...kept, id: newId };
    if (newId === id && next === kept) continue;
    work.register();
    stamp(copy.entity, ANNOT_APP, { [TABLE_ID]: newId, [TABLE_OPTIONS_KEY]: tableOptionsToXData(next) });
    work.replace([copy]);
  }
  await work.finish();
  return followers;
}
