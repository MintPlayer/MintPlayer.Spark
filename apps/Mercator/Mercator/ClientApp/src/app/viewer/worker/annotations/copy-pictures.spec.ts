import { composeSimilarity, Dimension, Line, MText, newEntitiesCommand, PartEncoder, rotationAbout, transformEntity, translation, type Command, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import { joined } from '../../styles/styles-host';
import { applyDimension } from './apply-dimensions';
import { relinkCopies } from './dimension-links';
import { scanDimensions } from './dimension-scan';
import { context, hex, linked, reactorsOf, request } from './dimension-test-kit';
import { dimensionPictures } from './transform-pictures';

// A copied sheet and a sheet made from a template paste their shapes as the worker's paste does (annotation PRD D6, D28, D29): each
// dimension is made again in a block of its own, its link goes to the copied shapes, and the blocks are in the same command as the
// shapes, so one undo takes all back. A sheet's paper and a view's model space differ only in the owner of the shapes.

async function pasted(host: SurveyHost, handles: string[]): Promise<{ command: Command; news: Map<string, string> }> {
  const news = new Map<string, string>();
  const copies: { old: string; entity: Dimension | Line }[] = [];
  const items: { before: Dimension; entity: Dimension; fresh: true }[] = [];
  for (const handle of handles) {
    const [read] = await host.readShapes([{ handle, cell: null }], true);
    const entity = host.view.builder.detached(read.records, new Map(read.records.map(([key]) => [key, host.view.seed.take()])))[0] as Dimension | Line;
    news.set(handle, hex(entity.handle));
    copies.push({ old: handle, entity });
    if (entity instanceof Dimension) items.push({ before: host.view.builder.detached(read.records)[0] as Dimension, entity, fresh: true });
  }
  relinkCopies(copies);
  const pictures = await dimensionPictures(host, request('Paste'), context(host), items);
  return { command: joined(pictures, newEntitiesCommand('Paste', copies.map((copy) => copy.entity))), news };
}

const blockOf = (host: SurveyHost, handle: string): { name: string; shapes: string } => {
  const dimension = host.view.builder.entities([]).document.blockRecords.entries().flatMap((block) => block.entities).find((entity) => hex(entity.handle) === handle) as Dimension;
  return { name: dimension.block!.name, shapes: JSON.stringify(dimension.block!.entities.map((entity) => entity.constructor.name)) };
};

// EXPLODE of an insert whose block holds a dimension (the kernel refuses a dimension or a leader itself): the dimension comes out
// moved by the insert's similarity, in a block of its own, and its picture is exactly the old picture moved the same way (D28).
describe('a dimension that EXPLODE took out of a block', () => {
  const rounded = (n: number): number => Math.round(n * 1e6) / 1e6;
  /** What the block draws, as sorted text: the ends of its lines and the places and values of its texts. */
  const drawn = (entities: readonly unknown[]): string[] =>
    entities
      .flatMap((entity) => {
        if (entity instanceof Line) {
          const ends = [[entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]].map((p) => p.map(rounded).join(',')).sort();
          return [`line ${ends.join(' ')}`];
        }
        if (entity instanceof MText) return [`text ${entity.value} ${rounded(entity.insertPoint.x)},${rounded(entity.insertPoint.y)}`];
        return [];
      })
      .sort();

  it('is built in a block of its own that draws what the old one drew, moved by the same similarity', async () => {
    const host = surveyHost();
    const { found } = await linked(host);
    // The harness' drawing has no dimension style table, so the dimension is built once from what the entity says; that is its drawn look.
    const settle = host.view.builder.detached(found.copy.records as never)[0] as Dimension;
    await host.applyEdit((await dimensionPictures(host, request('Settle'), context(host), [{ before: settle, entity: settle, fresh: false }])).operations, [MODEL_SPACE], 0);
    const original = (await scanDimensions(host))[0].copy.entity as Dimension;
    const similarity = composeSimilarity(translation(100, 5), rotationAbout([0, 0], Math.PI / 2));
    const afterwards = (source: Entity): Entity => {
      const records = new PartEncoder().entity(source, 0);
      return host.view.builder.detached(records, new Map(records.map(([key]) => [key, host.view.seed.take()])))[0] as Entity;
    };
    const expected = original.block!.entities.map(afterwards);
    for (const entity of expected) transformEntity(entity, similarity);
    const pristine = host.view.builder.detached(found.copy.records as never)[0] as Dimension;
    const piece = afterwards(original) as Dimension;
    transformEntity(piece, similarity);
    const pictures = await dimensionPictures(host, request('Explode'), context(host), [{ before: pristine, entity: piece, fresh: true }]);
    await host.applyEdit(pictures.operations, [MODEL_SPACE], 0);
    expect(piece.block!.name).not.toBe(original.block!.name);
    expect(drawn(piece.block!.entities)).toEqual(drawn(expected));
    expect(drawn(piece.block!.entities).length).toBeGreaterThan(2);
  });
});

describe('a pasted dimension (a copied sheet, a sheet from a template)', () => {
  it('has a block of its own and follows the copied shape; the original keeps its block and its link', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const before = blockOf(host, found.handle);
    const { command, news } = await pasted(host, [line, found.handle]);
    await host.applyEdit(command.operations, [MODEL_SPACE], 0);
    const copy = blockOf(host, news.get(found.handle)!);
    expect(copy.name).not.toBe(before.name);
    // Changing the copy's text builds its block again, and only its own.
    await applyDimension(host, request('Text', [news.get(found.handle)!]), { op: 'change', change: { kind: 'text', text: 'typed' } } as never, context(host));
    expect(blockOf(host, found.handle)).toEqual(before);
    const all = await scanDimensions(host);
    expect(all.find(({ handle }) => handle === found.handle)!.association?.refs[0]?.shape).toBe(line);
    expect(all.find(({ handle }) => handle === news.get(found.handle))!.association?.refs[0]?.shape).toBe(news.get(line));
    expect(reactorsOf(host, line)).toHaveLength(1);
  });

  it('one undo takes back the shapes, the dimensions and their blocks', async () => {
    const host = surveyHost();
    const { line, found } = await linked(host);
    const { command, news } = await pasted(host, [line, found.handle]);
    const name = (): string | undefined => host.view.builder.entities([]).document.blockRecords.entries().map((block) => block.name).find((n) => n.startsWith('*D') && n !== '*D1');
    await host.applyEdit(command.operations, [MODEL_SPACE], 0);
    expect(name()).toBeDefined();
    host.view.builder.apply(command.inverses);
    const document = host.view.builder.entities([]).document;
    expect(name()).toBeUndefined();
    expect(document.blockRecords.entries().flatMap((block) => block.entities).some((entity) => hex(entity.handle) === news.get(found.handle))).toBe(false);
  });
});
