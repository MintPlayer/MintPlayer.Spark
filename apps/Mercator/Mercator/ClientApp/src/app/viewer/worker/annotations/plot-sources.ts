import { Insert, type AttributeEntity } from '@mintplayer/mercator-cad';
import { attributeDefinitionsOf, fieldOf, type PlanAttribute, type PlanSources } from '@mintplayer/mercator-snap';
import { placedCopies } from '../../styles/placed-copies';
import type { StylesHost } from '../../styles/styles-host';
import { carrying, TABLE_ID } from './apply-annotate';

// What the drawing says of itself for the check before plotting (D12, F3): title block attributes through `MERCATOR_FIELD`, and the
// north arrows and scale bars by Mercator's own keys. Read, never guessed: what the drawing does not say stays unknown.

/** Every INSERT's attributes that fill in a field (scale, date, coordinate system, ...), with the insert they are in. */
async function attributes(host: StylesHost): Promise<PlanAttribute[]> {
  const inserts = await placedCopies(host, ['"Insert"'], (record) => record.$t === 'Insert');
  const found: PlanAttribute[] = [];
  for (const { entity, records } of inserts) {
    if (!(entity instanceof Insert) || entity.block === null) continue;
    const fields = new Map(attributeDefinitionsOf(entity.block).map((definition) => [definition.tagName.toUpperCase(), fieldOf(definition)]));
    for (const attribute of entity.attributes as AttributeEntity[]) {
      const field = fields.get(attribute.tagName.toUpperCase())?.kind ?? null;
      found.push({ insert: records[0][0], tag: attribute.tagName, value: attribute.value, field });
    }
  }
  return found;
}

/** The ids of the tables of one kind (`north`, `scaleBar`), by the kind their stored options say. */
async function tablesOfKind(host: StylesHost, kind: string): Promise<string[]> {
  const anchors = await carrying(host, TABLE_ID);
  return anchors.flatMap(({ values }) => {
    const options = values.get('tableOptions');
    if (typeof options !== 'string') return [];
    try {
      return (JSON.parse(options) as { kind?: string }).kind === kind ? [String(values.get(TABLE_ID))] : [];
    } catch {
      return [];
    }
  });
}

/** What the drawing says: the title block's fields, the north arrows and scale bars, its scale and its coordinate system (if any). */
export async function planSources(host: StylesHost, coordinateSystem: string | null): Promise<PlanSources> {
  return {
    attributes: await attributes(host),
    northArrows: await tablesOfKind(host, 'north'),
    scaleBars: await tablesOfKind(host, 'scaleBar'),
    scale: host.view.styles.scale > 0 ? host.view.styles.scale : null,
    coordinateSystem,
  };
}

