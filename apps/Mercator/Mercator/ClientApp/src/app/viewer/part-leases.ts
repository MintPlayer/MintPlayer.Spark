import {
  PartLeases as SharedPartLeases,
  type LeaseAnswer as SharedLeaseAnswer,
  type PartLeasesHost as SharedPartLeasesHost,
  type PartsNews as SharedPartsNews,
} from '@mintplayer/ng-spark/co-editing';
import { SCHEMATIC, WHOLE } from './drawing-parts';
import type { HandleRange } from './view.protocol';

// The parts of a drawing that this tab holds (docs/mercator_PRD.md D4, docs/mercator_multi_board_PRD.md §8.2). How they are renewed, asked for,
// lent and given up is the shared `PartLeases` of `@mintplayer/ng-spark/co-editing`; here are the parts of a drawing and its handles.

export type { LeaseCall, LeaseStatus } from '@mintplayer/ng-spark/co-editing';

/** The server's answer to a lease call. */
export interface LeaseAnswer extends SharedLeaseAnswer<HandleRange> {
  readonly handles: HandleRange;
}

/** What the worker hears: the parts the tab has from now on, and those it no longer has. */
export type PartsNews = SharedPartsNews<HandleRange>;

export type PartLeasesHost = SharedPartLeasesHost<HandleRange>;

export class PartLeases extends SharedPartLeases<HandleRange> {
  constructor(host: PartLeasesHost) {
    super(host, { whole: WHOLE, leading: [WHOLE, SCHEMATIC] });
  }
}
