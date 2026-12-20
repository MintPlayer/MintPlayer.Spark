import { headerCommand, recordValueOf, type EnclosureCase, type RecordObject } from '@mintplayer/mercator-cad';
import { caseOf } from '@mintplayer/mercator-enclosure';
import type { StylesHost } from '../styles/styles-host';

// The case of an enclosure (docs/mercator_multi_board_PRD.md D20): a member of the drawing's header, as its unit is. Each change is one step of undo.

/** Sets the numbers of the case; null takes them away, and it is the one Mercator makes without being told anything. */
export async function caseModify(host: StylesHost, name: string, settings: EnclosureCase | null): Promise<void> {
  const started = performance.now();
  const header = host.view.contentHead.document['header'] as RecordObject | undefined;
  const command = host.recorded(settings === null ? headerCommand(name, header, {}, ['enclosure']) : headerCommand(name, header, { enclosure: recordValueOf(caseOf(settings)) }, []));
  await host.applyEdit(command.operations, [], started);
}
