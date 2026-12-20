import { addEntitiesCommand, fromRecords, newEntitiesCommand, readDxf, replaceCommand, transformEntity, translation, type CadDocument, type CadRecords, type Circle, type Entity } from '@mintplayer/mercator-cad';
import { importedDesignToDrawing, millimetreDrawing, readEagleDesign } from '@mintplayer/mercator-pcb';
import type { LinkChange } from '@mintplayer/mercator-snap';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { surveyHostOver, type SurveyHost } from '../points/survey-host.testing';
import { hexOf } from '../styles/styles-host';
import type { ViewRequest } from '../view.protocol';
import { copiesOf } from './pcb-board-edits';
import { linkModify } from './reference-links';

// An invented board of 40 by 20 mm with a connector J1, and the drawing of its enclosure as a user draws it, for the specs of the two.

export const DESIGN = 'drawings/design';
export const BOX = 'drawings/box';

const board = (x: number, y: number): string => `<?xml version="1.0" encoding="utf-8"?>
<eagle version="9.6.2"><drawing>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
</layers>
<board><plain>
<wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/>
<wire x1="40" y1="0" x2="40" y2="20" width="0" layer="20"/>
<wire x1="40" y1="20" x2="0" y2="20" width="0" layer="20"/>
<wire x1="0" y1="20" x2="0" y2="0" width="0" layer="20"/>
</plain>
<libraries><library name="jack"><packages><package name="JACK">
<circle x="0" y="0" radius="3" width="0.2" layer="21"/>
<pad name="1" x="-1.27" y="0" drill="0.9" diameter="1.8"/>
<pad name="2" x="1.27" y="0" drill="0.9" diameter="1.8"/>
</package></packages></library></libraries>
<elements><element name="J1" library="jack" package="JACK" value="" x="${x}" y="${y}"/></elements>
<signals><signal name="GND"><contactref element="J1" pad="1"/></signal></signals>
</board></drawing></eagle>`;

export function design(x: number, y: number): CadDocument {
  const { design: read, error } = readEagleDesign('', board(x, y), 'Test');
  if (error !== '') throw new Error(error);
  return importedDesignToDrawing(readDxf(newDrawingBytes()).document, read);
}

export const documentOf = (host: SurveyHost): CadDocument => host.view.builder.entities([]).document;
export const rounded = (values: readonly number[]): number[] => values.map((value) => Math.round(value * 1000) / 1000 + 0);

/** The whole drawing of a host whose shapes were all drawn in this session, as another page reads it. */
export function recordsOf(host: SurveyHost): CadRecords {
  const { head, blocks } = host.view.builder.currentRecords();
  return { ...head, records: new Map([...head.records, ...blocks]) };
}

/** An empty enclosure drawing, and what a user does in it. */
export function enclosure() {
  const { host, model } = surveyHostOver(millimetreDrawing(readDxf(newDrawingBytes()).document));
  const request = (change: LinkChange) => ({ type: 'modify', seq: 1, owner: model, name: 'Links', entities: [], change }) as unknown as Extract<ViewRequest, { type: 'modify' }>;
  const link = (op: LinkChange['op']): Promise<void> => linkModify(host, request({ kind: 'link', op }), { kind: 'link', op });
  const draw = async (entity: Entity): Promise<string> => {
    const document = documentOf(host);
    addEntitiesCommand('Draw', [entity], document.modelSpace()!, document.layers.get('0')!, host.view.seed);
    const command = newEntitiesCommand('Draw', [entity]);
    host.placeNew(model, document, [entity], command.operations);
    await host.applyEdit(command.operations, [], 0);
    return hexOf(entity.handle);
  };
  const entityOf = (handle: string): Entity => fromRecords(recordsOf(host)).modelSpace()!.entities.find((entity) => hexOf(entity.handle) === handle)!;
  const centre = (handle: string): number[] => {
    const { center } = entityOf(handle) as Circle;
    return rounded([center.x, center.y]);
  };
  const move = async (handle: string, dx: number, dy: number): Promise<void> => {
    const [copy] = await copiesOf(host, [{ handle, cell: null }]);
    transformEntity(copy.entity, translation(dx, dy));
    await host.applyEdit(replaceCommand('Move', [copy]).operations, [], 0);
  };
  const reference = () => documentOf(host).blockRecords.entries().find((block) => block.link !== null)!;
  return { host, link, draw, move, centre, reference };
}
